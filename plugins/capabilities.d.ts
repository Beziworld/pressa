import '../src/core/roles.ts';

/** Permissions of the bundled plugins. A misspelt name is found while the code is checked, not by a person who is refused. */
declare module '../src/core/roles.ts' {
  interface AddedCapabilities {
    bookings: true;
    giving: true;
    manage_backups: true;
    meals: true;
    members: true;
    newsletter: true;
    newsroom: true;
    newsroom_pay: true;
    shop_invoices: true;
    shop_orders: true;
    shop_reports: true;
    shop_stock: true;
    stats: true;
    support: true;
    teach: true;
    view_entries: true;
  }
}
