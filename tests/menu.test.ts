import { expect, it } from 'vitest';
import { isUnfolded, type NavGroup } from '../src/admin/nav.ts';

const group = (extra: Partial<NavGroup> = {}): NavGroup => ({
  name: 'people',
  label: 'People',
  items: [{ label: 'Users', url: '/admin/users', icon: 'users' }],
  ...extra,
});
it('unfolds the group of the screen, then follows the person, then the group itself', () => {
  expect(isUnfolded(group({ open: false }), '/admin/users/3', 'people:0')).toBe(true);
  expect(isUnfolded(group({ open: false }), '/admin', 'look:0,people:1')).toBe(true);
  expect(isUnfolded(group(), '/admin', 'people:0')).toBe(false);
  expect(isUnfolded(group({ open: false }), '/admin', '')).toBe(false);
  expect(isUnfolded(group(), '/admin', 'nonsense')).toBe(true);
});
it('remembers groups added by plugins, whatever their labels hold', () => {
  const own = group({ name: undefined, label: 'Tools: advanced, więcej' });
  expect(isUnfolded(own, '/admin', `${encodeURIComponent(own.label)}:0`)).toBe(false);
});
