/// <reference types="astro/client" />
declare namespace App {
  interface Locals {
    user: import('./core/users').User | null;
    query?: import('./core/query').SiteQuery;
    address: string;
    /** Comment that was not accepted, shown again in the form. */
    draft?: string;
    preview?: Record<string, any>;
    /** Release the site is shown with before it goes out. */
    release?: { id: number; name: string };
  }
}
