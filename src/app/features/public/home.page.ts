import { Component, inject, OnInit } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { IonButton } from '@ionic/angular';
import { PublicLayoutComponent } from './public-layout.component';
import { PUBLIC_STYLES } from './public.styles';

@Component({
  selector: 'app-home-public',
  standalone: true,
  imports: [RouterLink, IonButton, PublicLayoutComponent],
  template: `
    <app-public-layout>
      <section class="hero">
        <div class="wrap">
          <div class="eyebrow" style="color:#5eead4">Healthcare staffing, simplified</div>
          <h1>Verified medical staff, on demand.</h1>
          <p class="lead">MediDuty connects hospitals and clinics with credential-checked doctors, nurses, pharmacists and ward staff for locum shifts, with payment held in escrow and released the same day.</p>
          <div class="cta">
            <ion-button size="large" routerLink="/auth/register">I am a hospital</ion-button>
            <ion-button size="large" fill="outline" color="light" routerLink="/auth/register">I am a practitioner</ion-button>
          </div>
        </div>
      </section>

      <section class="wrap">
        <div class="eyebrow">Why MediDuty</div>
        <h2>Built for trust on both sides of the shift</h2>
        <div class="grid">
          <div class="card"><h3>Verified before they work</h3><p>Council registrations, PAN, GSTIN and identity are checked against primary sources. Nothing is shown to you as verified unless it is.</p></div>
          <div class="card"><h3>Money held safely</h3><p>Hospitals fund a shift up front. The amount sits in escrow until checkout, so practitioners know they will be paid and hospitals only pay for shifts worked.</p></div>
          <div class="card"><h3>One clear rate</h3><p>Hospitals pay a single all-inclusive shift rate. Practitioners see exactly what they will receive. No haggling, no hidden line items on your screen.</p></div>
          <div class="card"><h3>Same-day payouts</h3><p>When the hospital confirms checkout with the arrival code, payment is released to the practitioner's UPI or bank account.</p></div>
        </div>
      </section>

      <section class="band">
        <div class="wrap">
          <div class="eyebrow">How it works</div>
          <h2>From a vacant shift to a paid one in four steps</h2>
          <div class="grid">
            <div class="card"><div class="num">1</div><h3>Post and fund</h3><p>The hospital posts a shift and funds it from its wallet.</p></div>
            <div class="card"><div class="num">2</div><h3>Accept</h3><p>A verified professional in the right role accepts it.</p></div>
            <div class="card"><div class="num">3</div><h3>Work</h3><p>They check in on site and complete the shift.</p></div>
            <div class="card"><div class="num">4</div><h3>Get paid</h3><p>A 6-digit arrival code confirms checkout and releases payment.</p></div>
          </div>
          <div class="cta"><ion-button fill="outline" routerLink="/how-it-works">See the full walkthrough</ion-button></div>
        </div>
      </section>

      <section class="wrap">
        <div class="eyebrow">Who it is for</div>
        <h2>Every role a ward needs</h2>
        <div class="grid">
          <div class="card"><h3>Doctors</h3><p>Fill locum duties on your schedule.</p></div>
          <div class="card"><h3>Nurses</h3><p>Including ANM and GNM, in wards and critical care.</p></div>
          <div class="card"><h3>Pharmacists</h3><p>Dispensing cover for hospitals and in-house pharmacies.</p></div>
          <div class="card"><h3>Ward boys and GDAs</h3><p>Patient transport and ward assistance.</p></div>
          <div class="card"><h3>Hospitals and clinics</h3><p>Cover gaps quickly without a long hiring cycle.</p></div>
        </div>
        <div class="cta"><ion-button routerLink="/what-we-offer">What we offer</ion-button></div>
      </section>
    </app-public-layout>
  `,
  styles: [PUBLIC_STYLES],
})
export class HomePublicPage implements OnInit {
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);
  ngOnInit(): void {
    this.title.setTitle('MediDuty – Hire & Find Locum Doctors, Nurses, Pharmacists & Ward Boys');
    this.meta.updateTag({ name: 'description', content: 'Verified locum staffing for hospitals in India. Escrow-protected shifts and same-day payouts for doctors, nurses, pharmacists and ward staff.' });
  }
}
