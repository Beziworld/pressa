/// <reference types="astro/client" />
declare namespace App {
  interface Locals {
    user: import('./core/users').User | null;
    query?: import('./core/query').SiteQuery;
    address: string;
    preview?: Record<string, any>;
  }
}
