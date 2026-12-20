// Development defaults. Replace the placeholders with your Supabase project values.
// The anon key is safe to ship in the client; all data access is enforced by RLS.
export const environment = {
  production: false,
  supabaseUrl: 'https://YOUR-PROJECT.supabase.co',
  supabaseAnonKey: 'YOUR-ANON-KEY',
  // Shown on the "Account Suspended" screen. Replace with real contacts before launch.
  supportEmail: 'support@your-domain.example',
  supportPhone: '+91-00000-00000',
  // Printed on invoices and statements. PLACEHOLDERS - replace with your registered entity details and have your CA
  // confirm the invoice format (GSTIN, SAC code, invoice numbering) before issuing real invoices.
  platform: {
    legalName: 'YOUR LEGAL ENTITY NAME',
    gstin: 'YOUR-GSTIN',
    address: 'Registered office address',
  },
};
