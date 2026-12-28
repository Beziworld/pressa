# Taking part

Thank you for looking at Pressa. Faults, ideas, translations and code are all welcome.

## Reporting a fault

Say what you did, what you expected and what happened. Add the version from the Updates screen, the database, and whether the site runs on a hosting account, on a server or in Docker. Security problems go through [SECURITY.md](SECURITY.md), never through a public issue.

## Where to begin

[How the code is built](docs/architecture.md) shows where things are and why. Issues with the label [good first issue](https://github.com/Beziworld/pressa/labels/good%20first%20issue) are small and described. Ask in the issue when something is unclear.

You do not have to write code. Corrections of translations, trials on a hosting account and descriptions of what was hard to understand help just as much.

## Changing the code

1. Open an issue before a larger change, so nobody works in vain.
2. Branch from `dev`: `task-short-name`, `refactor-short-name` or `docs-short-name`. A fix of a published version starts from the branch of its line. See [Releases and branches](docs/releasing.md).
3. Keep a pull request to one subject. Around 400 changed lines is a good limit.
4. A fix comes with a test that fails without it.
5. Run `npm run format`, `npm run check`, `npm test` and `npm run build`.

You need Node.js 24 or newer:

```bash
npm install
npm run pressa install -- --driver sqlite
npm run dev
```

The tests run on SQLite. For the other databases give a server:

```bash
TEST_POSTGRES=postgres://user:pass@127.0.0.1:5432 npm test
TEST_MYSQL=mysql://root:pass@127.0.0.1:3306 npm test
```

## Style

- Commit subjects follow [Conventional Commits](https://www.conventionalcommits.org): `fix: keep the order of pictures`. English, imperative, up to 100 characters.
- Comments are in English and say why, not what.
- Texts people see are Polish in the source, inside `t('…')`, and translated in `src/lang`. Run `npm run pressa strings` to collect them.
- A change people can notice gets a line in `CHANGELOG.md` in English, Polish and German.
- Anything that comes from outside is checked on the server, whatever the browser did.

By sending a change you agree to publish it under the [MIT licence](LICENSE).
