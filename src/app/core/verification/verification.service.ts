import { Injectable, inject } from '@angular/core';
import { Camera, CameraDirection, CameraResultType, CameraSource } from '@capacitor/camera';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { AuthService } from '../auth.service';
import { Credential, CredentialKind, CredentialStatus } from '../models';
import { SupabaseService } from '../supabase.service';

const BUCKET = 'credentials';
const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'application/pdf'];
const EXT_BY_MIME: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' };

export interface CheckResult {
  credentialId?: string;
  status: CredentialStatus;
  message?: string;
}

/**
 * Client side of the credentialing engine.
 *  - Document files go to a PRIVATE bucket under `{userId}/…` and are only ever opened via short-lived signed URLs.
 *  - Identity checks (council, Aadhaar, PAN, GSTIN) run in the `verify-credential` Edge Function, where the
 *    provider API keys live. The browser never talks to a KYC provider directly.
 */
@Injectable({ providedIn: 'root' })
export class VerificationService {
  private readonly sb = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);

  async listMine(): Promise<Credential[]> {
    const { data, error } = await this.sb.from('credentials').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []) as Credential[];
  }

  // ------------------------------- documents -------------------------------

  async uploadDocument(kind: CredentialKind, file: Blob): Promise<void> {
    const uid = this.requireUserId();
    if (!ALLOWED_MIME.includes(file.type)) throw new Error('Only JPG, PNG or PDF files are accepted.');
    if (file.size > MAX_BYTES) throw new Error('File is too large (max 10 MB).');

    const path = `${uid}/${kind.toLowerCase()}/${Date.now()}.${EXT_BY_MIME[file.type]}`;
    const { error: upErr } = await this.sb.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
    if (upErr) throw upErr;

    const { error: insErr } = await this.sb.from('credentials').insert({ user_id: uid, kind, file_path: path });
    if (insErr) {
      await this.sb.storage.from(BUCKET).remove([path]); // do not leave orphaned files behind
      throw insErr;
    }
  }

  async saveEmergencyContact(name: string, phone: string, relation: string): Promise<void> {
    const uid = this.requireUserId();
    const { error } = await this.sb
      .from('credentials')
      .insert({ user_id: uid, kind: 'EMERGENCY_CONTACT', metadata: { name, phone, relation } });
    if (error) throw error;
  }

  /** Native camera (front-facing). On the web the page falls back to an <input capture="user">. */
  async captureSelfie(): Promise<Blob> {
    const photo = await Camera.getPhoto({
      quality: 80,
      resultType: CameraResultType.DataUrl,
      source: CameraSource.Camera,
      direction: CameraDirection.Front,
      correctOrientation: true,
      saveToGallery: false,
    });
    if (!photo.dataUrl) throw new Error('Could not read the photo. Please try again.');
    return (await fetch(photo.dataUrl)).blob();
  }

  /** Short-lived (2 min) link for viewing a stored document. Never persist or share these URLs. */
  async signedUrl(path: string, ttlSeconds = 120): Promise<string> {
    const { data, error } = await this.sb.storage.from(BUCKET).createSignedUrl(path, ttlSeconds);
    if (error || !data) throw error ?? new Error('Could not create a secure link.');
    return data.signedUrl;
  }

  // ----------------------------- provider checks -----------------------------

  councilCheck(input: { council: string; registrationNumber: string; registrationYear: number }): Promise<CheckResult> {
    return this.invoke('council_check', input);
  }
  aadhaarStart(aadhaar: string): Promise<{ requestId: string }> {
    return this.invoke('aadhaar_start', { aadhaar });
  }
  aadhaarVerify(requestId: string, otp: string): Promise<CheckResult> {
    return this.invoke('aadhaar_verify', { requestId, otp });
  }
  panVerify(pan: string): Promise<CheckResult> {
    return this.invoke('pan_verify', { pan });
  }
  digilockerPull(): Promise<CheckResult> {
    return this.invoke('digilocker_pull', {});
  }
  gstinVerify(gstin: string): Promise<CheckResult> {
    return this.invoke('gstin_verify', { gstin });
  }

  private async invoke<T>(action: string, payload: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.sb.functions.invoke('verify-credential', { body: { action, ...payload } });
    if (error) {
      let message = error.message;
      if (error instanceof FunctionsHttpError) {
        try {
          const body = (await error.context.json()) as { error?: string };
          if (body.error) message = body.error;
        } catch {
          /* keep the generic message */
        }
      }
      throw new Error(message);
    }
    return data as T;
  }

  private requireUserId(): string {
    const id = this.auth.session()?.user.id;
    if (!id) throw new Error('You are signed out. Please sign in again.');
    return id;
  }
}
