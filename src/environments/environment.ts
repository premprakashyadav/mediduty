// Development defaults. Replace the placeholders with your Supabase project values.
// The anon key is safe to ship in the client; all data access is enforced by RLS.
export const environment = {
  production: false,
  supabaseUrl: 'https://ybgbookgzgfsplppuxye.supabase.co',
  supabaseAnonKey: 'sb_publishable_Flp8qfzTsstfduE589gwTA_IU0wBcuH',
  // Shown on the "Account Suspended" screen. Replace with real contacts before launch.
  supportEmail: 'prem.sy89@gmail.com',
  supportPhone: '+91-9987557259',
  // Printed on invoices and statements. PLACEHOLDERS - replace with your registered entity details and have your CA
  // confirm the invoice format (GSTIN, SAC code, invoice numbering) before issuing real invoices.
  platform: {
    legalName: 'Mediduty',
    gstin: 'YOUR-GSTIN',
    address: 'Malad east, Mumbai - 400097',
  },
};
