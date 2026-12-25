import { Component, inject, OnInit } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { environment } from '../../../environments/environment';
import { PublicLayoutComponent } from './public-layout.component';
import { PUBLIC_STYLES } from './public.styles';

const UPDATED = '25 December 2026';

/*
 * DRAFT legal text. It must be reviewed and adapted by a qualified Indian
 * lawyer before launch. Items in [square brackets] are decisions for the
 * operator (retention periods, governing law, etc.).
 */

@Component({
  selector: 'app-privacy',
  standalone: true,
  imports: [RouterLink, PublicLayoutComponent],
  template: `
    <app-public-layout>
      <article class="narrow legal">
        <div class="eyebrow">Legal</div>
        <h1>Privacy Policy</h1>
        <p class="muted">Last updated: {{ updated }}</p>
        <div class="note"><p><strong>Draft for legal review.</strong> This policy has not yet been reviewed by counsel. Operator: complete the bracketed items and have it checked against the Digital Personal Data Protection Act, 2023 and its Rules before launch.</p></div>

        <h2>1. Who we are</h2>
        <p>MediDuty is operated by {{ env.platform.legalName }}, {{ env.platform.address }} ("MediDuty", "we", "us"). For the purposes of the Digital Personal Data Protection Act, 2023 (DPDP Act), we are the Data Fiduciary for personal data processed through the MediDuty website and apps.</p>

        <h2>2. Who this applies to</h2>
        <p>Doctors, nurses, pharmacists, ward boys and GDAs ("practitioners"), authorised representatives of hospitals and clinics, and visitors to this site. You must be at least 18 years old to create an account. We do not knowingly collect data from children.</p>

        <h2>3. What we collect and why</h2>
        <ul>
          <li><strong>Account data:</strong> name, email address, mobile number, role, city, address and availability. Used to create and run your account and match shifts.</li>
          <li><strong>Verification data:</strong> council registration number and council or state, PAN, GSTIN (hospitals), drug licence number (pharmacists), and uploaded documents such as certificates, ID proof and establishment registration. Used to verify that you are who you say you are and are qualified to do the work.</li>
          <li><strong>Aadhaar:</strong> we store only the last four digits and the verification result. We do not store your full Aadhaar number. PAN is stored masked.</li>
          <li><strong>Payment data:</strong> UPI ID or bank account details for payouts, wallet and shift transactions. Card or UPI payment credentials are handled by our payment gateway, not by us.</li>
          <li><strong>Shift data:</strong> shifts posted, accepted and worked, check-in and checkout events, ratings, disputes and reliability score.</li>
          <li><strong>Technical data:</strong> device and log information needed to keep the service secure, and push notification tokens if you enable notifications.</li>
        </ul>
        <p>We process this data on the basis of your consent and for the limited purposes of providing the service, complying with law, and preventing fraud. We ask for your consent before submitting your identifiers to a verification service.</p>

        <h2>4. How documents are protected</h2>
        <p>Uploaded documents are held in private, encrypted storage. They are never public. MediDuty administrators open a document only through a short-lived link while reviewing a verification, and each review is recorded in an audit log.</p>

        <h2>5. Who we share data with</h2>
        <ul>
          <li><strong>Hospitals and practitioners:</strong> once a shift is accepted, the counterparty sees the details needed to carry it out: your name, role, verification status, rating and reliability score, and shift details. Documents are not shared.</li>
          <li><strong>Service providers (processors):</strong> cloud hosting and database (Supabase), payment gateway and payout provider, identity and registration verification provider (RPACPC), and SMS delivery (Fast2SMS). They process data only on our instructions. [Operator: confirm final provider list and hosting regions.]</li>
          <li><strong>Authorities:</strong> where required by law or a valid legal order.</li>
        </ul>
        <p>We do not sell your personal data.</p>

        <h2>6. How long we keep data</h2>
        <p>We keep account and verification data while your account is active and for [N years] afterwards where needed for legal, tax, accounting or dispute purposes. Financial records are kept for the period required by tax law. We then erase or anonymise the data. [Operator: set the periods with your CA and counsel.]</p>

        <h2>7. Your rights</h2>
        <p>Under the DPDP Act you may: access a summary of the personal data we hold; ask us to correct or complete it; ask us to erase it (subject to legal retention); withdraw consent; nominate someone to exercise your rights if you die or become incapacitated; and seek grievance redressal. Write to the contact below. Withdrawing consent for verification may mean you can no longer take or post shifts.</p>

        <h2>8. Security</h2>
        <p>We use access controls at the database level, encryption in transit and at rest, and audit logging. No system is perfectly secure. If a personal data breach affects you, we will notify you and the Data Protection Board as the law requires.</p>

        <h2>9. Cookies and local storage</h2>
        <p>We use browser storage only to keep you signed in and remember your theme setting. We do not run advertising trackers. [Operator: update if analytics are added.]</p>

        <h2>10. Changes</h2>
        <p>We may update this policy. If the change is material we will tell you in the app or by email.</p>

        <h2>11. Contact and grievance officer</h2>
        <p>Grievance Officer: [Name, designation]<br />Email: <a [href]="'mailto:' + env.supportEmail">{{ env.supportEmail }}</a><br />Phone: {{ env.supportPhone }}<br />Address: {{ env.platform.address }}</p>
        <p class="muted">See also our <a routerLink="/terms">Terms and Conditions</a>.</p>
      </article>
    </app-public-layout>
  `,
  styles: [PUBLIC_STYLES],
})
export class PrivacyPage implements OnInit {
  protected readonly env = environment;
  protected readonly updated = UPDATED;
  private readonly t = inject(Title);
  private readonly m = inject(Meta);
  ngOnInit(): void {
    this.t.setTitle('Privacy Policy – MediDuty');
    this.m.updateTag({ name: 'description', content: 'How MediDuty collects, uses and protects personal data.' });
  }
}

@Component({
  selector: 'app-terms',
  standalone: true,
  imports: [RouterLink, PublicLayoutComponent],
  template: `
    <app-public-layout>
      <article class="narrow legal">
        <div class="eyebrow">Legal</div>
        <h1>Terms and Conditions</h1>
        <p class="muted">Last updated: {{ updated }}</p>
        <div class="note"><p><strong>Draft for legal review.</strong> These terms have not yet been reviewed by counsel. Operator: have a lawyer confirm the marketplace structure, the independent-professional position, escrow and tax treatment, and complete the bracketed items before launch.</p></div>

        <h2>1. About these terms</h2>
        <p>These terms govern your use of MediDuty, operated by {{ env.platform.legalName }} ("MediDuty", "we"). By creating an account you agree to them and to our <a routerLink="/privacy">Privacy Policy</a>. You must be 18 or older and legally able to contract.</p>

        <h2>2. What MediDuty is</h2>
        <p>MediDuty is a technology marketplace that lets hospitals and clinics ("Hospitals") find and book healthcare professionals ("Practitioners") for individual shifts. We provide verification, escrow and payment tools. We are not a hospital or a healthcare provider and we do not give medical advice. Unless stated otherwise in writing, Practitioners work as independent professionals and are not our employees. [Counsel to confirm.]</p>

        <h2>3. Accounts and verification</h2>
        <ul>
          <li>You must give accurate information and keep it current. One person, one account.</li>
          <li>Practitioners must hold a valid registration or licence for their role. Hospitals must hold valid establishment registration.</li>
          <li>You can take or post shifts only after verification is complete. We may re-verify at any time.</li>
          <li>Verification confirms that registration details match records at the time of checking. It is not a guarantee of clinical competence or fitness for any task. The Hospital remains responsible for supervising and assigning duties.</li>
          <li>Keep your password and one-time codes private. You are responsible for activity on your account.</li>
        </ul>

        <h2>4. Shifts, pricing and escrow</h2>
        <ul>
          <li>The Hospital sets one all-inclusive rate for each shift. The Practitioner sees the amount they will receive before accepting. Platform charges are included in the Hospital's rate and are not billed separately. [Operator: confirm this fee model and its tax treatment with your CA.]</li>
          <li>A shift is published once the Hospital has funded it. Funds are held in escrow until the shift is completed, cancelled or resolved by dispute.</li>
          <li>On arrival the Practitioner checks in. At the end of the shift the Hospital enters the Practitioner's six-digit arrival code to confirm checkout, after which payout is released. After five incorrect code attempts, checkout is locked and needs admin help.</li>
          <li>Payouts go to the Practitioner's saved UPI ID or bank account. Payout timing also depends on our payment partners. Applicable taxes, including any tax deducted at source, may be withheld as the law requires.</li>
        </ul>

        <h2>5. Cancellations, no-shows and withdrawals</h2>
        <ul>
          <li>A Hospital that cancels more than 24 hours before the shift start receives a full refund to its wallet. Cancellation inside 24 hours [is handled as shown in the app at the time of cancelling].</li>
          <li>If a Practitioner does not arrive, the Hospital may mark a no-show. The funds return to the Hospital's wallet and the Practitioner's reliability score is reduced.</li>
          <li>A Practitioner who withdraws returns the shift to the open pool. Repeated late withdrawals reduce the reliability score and may lead to suspension.</li>
        </ul>

        <h2>6. Disputes</h2>
        <p>Either party may raise a dispute about a shift. Funds stay in escrow while an administrator reviews the evidence and decides whether to release payment, refund, or split. Our decision is final as between the parties for the purposes of the escrowed amount, without affecting any legal rights you have against each other.</p>

        <h2>7. Conduct</h2>
        <p>You must not: provide false information or documents; work or post a shift while your registration is lapsed, suspended or cancelled; take payment outside MediDuty for a shift found here; harass or discriminate against anyone; misuse the ratings system; or try to access data or accounts that are not yours.</p>

        <h2>8. Suspension and blacklisting</h2>
        <p>We may suspend or permanently blacklist an account for breach of these terms, fraud, patient-safety concerns or legal requirements. Every such action records a reason. You can contact us to appeal. Open shifts and held funds will be handled so that the other party is not unfairly harmed.</p>

        <h2>9. Fees and wallet</h2>
        <p>Hospitals add money to a wallet through our payment gateway. Wallet balances are used to fund shifts and are refunded as described above. [Operator: describe wallet withdrawal and expiry rules once confirmed with counsel and the payment partner.]</p>

        <h2>10. Our responsibility</h2>
        <p>We provide the platform "as is". To the extent the law allows, we are not liable for clinical outcomes, for acts or omissions of Hospitals or Practitioners, or for indirect or consequential loss. Our total liability for any claim relating to a shift is limited to the amount held for that shift. Nothing in these terms limits liability that cannot be limited by law. [Counsel to confirm.]</p>

        <h2>11. Intellectual property</h2>
        <p>The MediDuty name, software and content belong to us or our licensors. You get a limited, revocable right to use the service in line with these terms. You keep ownership of content you upload and allow us to use it to run the service.</p>

        <h2>12. Changes and ending your account</h2>
        <p>We may update these terms and will tell you about material changes. You can stop using MediDuty at any time after settling any open shifts, and may ask us to close your account, subject to legal retention.</p>

        <h2>13. Governing law and disputes</h2>
        <p>These terms are governed by the laws of India. The courts at [City, State] have exclusive jurisdiction, subject to any mandatory rights you have. [Operator/counsel: consider an arbitration clause.]</p>

        <h2>14. Contact</h2>
        <p>{{ env.platform.legalName }}, {{ env.platform.address }}<br />GSTIN: {{ env.platform.gstin }}<br />Email: <a [href]="'mailto:' + env.supportEmail">{{ env.supportEmail }}</a> · Phone: {{ env.supportPhone }}</p>
      </article>
    </app-public-layout>
  `,
  styles: [PUBLIC_STYLES],
})
export class TermsPage implements OnInit {
  protected readonly env = environment;
  protected readonly updated = UPDATED;
  private readonly t = inject(Title);
  private readonly m = inject(Meta);
  ngOnInit(): void {
    this.t.setTitle('Terms and Conditions – MediDuty');
    this.m.updateTag({ name: 'description', content: 'The terms for using the MediDuty marketplace.' });
  }
}
