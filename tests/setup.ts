import { configure } from '../src/core/db.ts';
import { loadOptions } from '../src/core/options.ts';
import { findUser, saveUser, type User } from '../src/core/users.ts';

export const PASSWORD = 'long-enough-password';
export async function freshSite(): Promise<void> {
  await configure({ driver: 'sqlite', file: ':memory:', prefix: 't_' });
  await loadOptions();
}
export async function account(login: string, role: string): Promise<User> {
  return (await findUser(await saveUser({ login, email: `${login}@example.com`, name: login, role, password: PASSWORD })))!;
}
