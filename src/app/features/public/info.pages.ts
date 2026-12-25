import { Component, inject, OnInit } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { IonButton } from '@ionic/angular';
import { PublicLayoutComponent } from './public-layout.component';
import { PUBLIC_STYLES } from './public.styles';

function setSeo(title: Title, meta: Meta, t: string, d: string): void {
  title.setTitle(`${t} – MediDuty`);
  meta.updateTag({ name: 'description', content: d });
}

@Component({
  selector: 'app-about',
  standalone: true,
  imports: [RouterLink, IonButton, PublicLayoutComponent],
  template: `
    <app-public-layout>
      <section class="wrap">
        <div class="eyebrow">About us</div>
        <h1>Staffing hospitals can trust, work professionals can rely on.</h1>
        <p class="lead">Hospitals lose shifts to last-minute gaps. Qualified professionals lose income to slow payments and unverifiable agents. MediDuty exists to fix both with checked credentials, held funds and quick payment.</p>
      </section>
      <section class="band">
        <div class="wrap">
          <h2>What we believe</h2>
          <div class="grid">
            <div class="card"><h3>Verification is non-negotiable</h3><p>Patients depend on the people on shift. We check registrations against registers and review what automation cannot clear.</p></div>
            <div class="card"><h3>Fair and predictable pay</h3><p>Practitioners see their payout before they accept. Funds are secured before the shift starts and released when it is done.</p></div>
            <div class="card"><h3>Privacy by design</h3><p>We keep only what we need. We never store a full Aadhaar number, documents sit in private encrypted storage, and staff open them only through short-lived links.</p></div>
            <div class="card"><h3>Human oversight</h3><p>Disputes, suspensions and credential reviews are decided by people, with every action recorded in an audit trail.</p></div>
          </div>
        </div>
      </section>
      <section class="wrap">
        <h2>Who we are</h2>
        <p>MediDuty is operated by the company named in the footer of this site. We are a technology marketplace: we connect healthcare facilities with independent professionals and handle verification, escrow and payment. We do not provide medical services and do not employ the professionals who take shifts.</p>
        <div class="cta"><ion-button routerLink="/auth/register">Join MediDuty</ion-button><ion-button fill="outline" routerLink="/how-it-works">How it works</ion-button></div>
      </section>
    </app-public-layout>
  `,
  styles: [PUBLIC_STYLES],
})
export class AboutPage implements OnInit {
  private readonly t = inject(Title);
  private readonly m = inject(Meta);
  ngOnInit(): void { setSeo(this.t, this.m, 'About us', 'MediDuty connects hospitals with verified locum medical staff, with escrow-protected payments.'); }
}

@Component({
  selector: 'app-offer',
  standalone: true,
  imports: [RouterLink, IonButton, PublicLayoutComponent],
  template: `
    <app-public-layout>
      <section class="wrap">
        <div class="eyebrow">What we offer</div>
        <h1>Everything to staff a shift, in one place.</h1>
        <p class="lead">Separate tools for hospitals and for the professionals who work their shifts, backed by the same verification and payment rails.</p>
      </section>
      <section class="band">
        <div class="wrap">
          <h2>For hospitals and clinics</h2>
          <div class="grid">
            <div class="card"><h3>Post a shift in a minute</h3><p>Choose the role, time and your all-inclusive rate. Add notes for the practitioner.</p></div>
            <div class="card"><h3>Verified staff only</h3><p>Only professionals with completed verification can accept your shifts.</p></div>
            <div class="card"><h3>Wallet and escrow</h3><p>Top up once, fund shifts from the wallet, and get refunds automatically on cancellations and no-shows.</p></div>
            <div class="card"><h3>Checkout by code</h3><p>Confirm completion with the practitioner's arrival code. No paperwork.</p></div>
            <div class="card"><h3>Statements and receipts</h3><p>Monthly statements and per-shift receipts, ready to download.</p></div>
            <div class="card"><h3>Ratings and reliability</h3><p>See each practitioner's reliability score before they arrive.</p></div>
          </div>
        </div>
      </section>
      <section class="wrap">
        <h2>For doctors, nurses, pharmacists and ward staff</h2>
        <div class="grid">
          <div class="card"><h3>Shifts that match your role</h3><p>Browse funded shifts for your profession and see your payout up front.</p></div>
          <div class="card"><h3>One verification, reused</h3><p>Complete your checklist once. Your documents stay in a private vault.</p></div>
          <div class="card"><h3>Same-day payouts</h3><p>Paid to your UPI ID or bank account once the hospital confirms checkout.</p></div>
          <div class="card"><h3>Protection when things go wrong</h3><p>Report a problem and your payout is held while an admin reviews it.</p></div>
          <div class="card"><h3>Build a reputation</h3><p>Ratings and a reliability score help you win more shifts.</p></div>
          <div class="card"><h3>Mobile app and web</h3><p>Use MediDuty in your browser or install it on Android and iOS.</p></div>
        </div>
      </section>
      <section class="band"><div class="wrap">
        <h2>Safeguards that run in the background</h2>
        <div class="grid">
          <div class="card"><h3>Primary-source checks</h3><p>Council registers, PAN and GST are verified through licensed verification services.</p></div>
          <div class="card"><h3>Private document storage</h3><p>Encrypted, access-controlled, opened only through short-lived links.</p></div>
          <div class="card"><h3>Account moderation</h3><p>Suspension and blacklisting with a mandatory reason and a full audit trail.</p></div>
        </div>
        <div class="cta"><ion-button routerLink="/auth/register">Create an account</ion-button></div>
      </div></section>
    </app-public-layout>
  `,
  styles: [PUBLIC_STYLES],
})
export class OfferPage implements OnInit {
  private readonly t = inject(Title);
  private readonly m = inject(Meta);
  ngOnInit(): void { setSeo(this.t, this.m, 'What we offer', 'Shift posting, verified staff, escrow and same-day payouts for hospitals and healthcare professionals.'); }
}

@Component({
  selector: 'app-how',
  standalone: true,
  imports: [RouterLink, IonButton, PublicLayoutComponent],
  template: `
    <app-public-layout>
      <section class="wrap">
        <div class="eyebrow">How MediDuty works</div>
        <h1>Two sides, one safe shift.</h1>
        <p class="lead">Here is what happens for each side, and where the money is at every step.</p>
      </section>
      <section class="band"><div class="wrap">
        <h2>If you are a hospital</h2>
        <div class="grid">
          <div class="card"><div class="num">1</div><h3>Register and verify</h3><p>Create a hospital account and submit your establishment registration, GSTIN, PAN and signatory letter.</p></div>
          <div class="card"><div class="num">2</div><h3>Top up your wallet</h3><p>Add money to the wallet through the payment gateway.</p></div>
          <div class="card"><div class="num">3</div><h3>Post and fund a shift</h3><p>Set one all-inclusive rate. Funding moves it into escrow and publishes the shift.</p></div>
          <div class="card"><div class="num">4</div><h3>Confirm checkout</h3><p>Enter the practitioner's 6-digit arrival code when the shift ends. Payment is released.</p></div>
        </div>
      </div></section>
      <section class="wrap">
        <h2>If you are a practitioner</h2>
        <div class="grid">
          <div class="card"><div class="num">1</div><h3>Register and verify</h3><p>Choose your role and complete its checklist: council registration, identity, PAN and more.</p></div>
          <div class="card"><div class="num">2</div><h3>Add a payout account</h3><p>Save your UPI ID or bank account so payment can reach you.</p></div>
          <div class="card"><div class="num">3</div><h3>Accept a shift</h3><p>Browse open shifts for your role, check the payout, and accept.</p></div>
          <div class="card"><div class="num">4</div><h3>Check in and get paid</h3><p>Check in on arrival. Show your arrival code at the end and receive your payout.</p></div>
        </div>
      </section>
      <section class="band"><div class="wrap">
        <h2>When something goes wrong</h2>
        <div class="grid">
          <div class="card"><h3>Cancellations</h3><p>Cancelling well ahead returns the funds. Cancelling close to the start may not be fully refundable.</p></div>
          <div class="card"><h3>No-shows</h3><p>If a practitioner does not arrive, the hospital marks a no-show, the funds return to its wallet, and the practitioner's reliability score drops.</p></div>
          <div class="card"><h3>Disputes</h3><p>Either side can raise a problem. The money stays in escrow while an admin reviews and decides.</p></div>
        </div>
        <div class="cta"><ion-button routerLink="/auth/register">Get started</ion-button><ion-button fill="outline" routerLink="/terms">Read the terms</ion-button></div>
      </div></section>
    </app-public-layout>
  `,
  styles: [PUBLIC_STYLES],
})
export class HowItWorksPage implements OnInit {
  private readonly t = inject(Title);
  private readonly m = inject(Meta);
  ngOnInit(): void { setSeo(this.t, this.m, 'How it works', 'How hospitals post and fund shifts, and how practitioners accept, work and get paid on MediDuty.'); }
}
