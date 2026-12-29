# Releases and branches

## Branches

| Branch | What it holds | Where changes come from |
| --- | --- | --- |
| `master` | the newest stable release, always | the branch of the newest line |
| `1.0.x`, `1.1.x`, `1.2.x` | one line of versions: its test versions, the release and every fix after it | `dev` on the day features are frozen, then fixes only |
| `dev` | finished work for the next line | `task-*`, `refactor-*` and `docs-*` |
| `task-*`, `refactor-*`, `docs-*` | one change | `dev`, or a line when it is a fix |
| `hotfix-*` | an urgent fix of a published version | the branch of that line |

`master`, `dev` and the branches of lines are changed only through pull requests with passing tests. Their history is never rewritten, and a published tag is never moved. A bad release is followed by the next number.

Every pull request goes through all the tests. When exactly the same files reach another branch within a week, the tests are not repeated, because they have already passed. The workflow that publishes a version always runs its own.

## Numbers

Versions follow [Semantic Versioning](https://semver.org).

| Change | Before 1.0.0 | From 1.0.0 |
| --- | --- | --- |
| a fix | 0.8.0 to 0.8.1 | 1.2.3 to 1.2.4 |
| a feature | 0.8.1 to 0.9.0 | 1.2.4 to 1.3.0 |
| a change that breaks something | 0.8.1 to 0.9.0 | 1.3.0 to 2.0.0 |

What must not break within 1.x is listed in [Compatibility](compatibility.md).

A fix is a change after which the owner of a site has nothing to learn and nothing to check. A new setting, a changed default or a different look is a feature, however small.

Test versions are called `1.0.0-beta.1` and `1.0.0-rc.1`. The number on `dev` ends with `-dev` and is never published.

## What an owner sees

The Updates screen keeps two things apart:

- **Fixes of the installed line** can install themselves when the owner switches that on.
- **A new version** never installs itself. It says what every version on the way brings, asks for confirmation and the password, and can be declined. Whoever declines keeps seeing the fixes of their own line, and is asked again only when the next line appears.

The way to a new version starts from the last fix of the present one, because that is the tested way.

## Publishing

Nobody makes tags by hand. `scripts/release-plan.ts` decides after every push, and the workflow builds, tests, signs and publishes.

1. When `dev` has everything planned, a branch such as `1.1.x` is made from it, and `dev` moves on to `1.2.0-dev`.
2. The branch takes only fixes. Setting the number to `1.1.0-beta.1` or `1.1.0-rc.1` publishes a test version.
3. When nothing serious is left, the number becomes `1.1.0`, the entry in the changelog gets its date, and `node scripts/seal.ts 1.1.0` remembers the structure of its database for the tests of updates.
4. A pull request brings the branch to `master`. The workflow refuses to publish when the two hold different files.

Before it builds, the workflow goes through the checkout on the test systems of payment operators (`npm run test:checkout`). PayU has a public test account. Stripe and Przelewy24 take part when the repository has the secrets `TEST_STRIPE_KEY`, `TEST_P24_MERCHANT`, `TEST_P24_CRC` and `TEST_P24_REPORTS`, with keys of test accounts only.

## Kit, clients and catalogue

A release also carries `pressa-kit.tgz` for authors of plugins, `pressa-client.tgz` for JavaScript and `pressa-client-php.zip`. `npm run reference` writes the reference and the types of the clients from the code, and a test fails when they are out of date.

The catalogue of plugins lives in `catalog/`. The workflow checks submissions in every pull request. After the merge to `dev` it signs the list with the key of releases and puts it on the branch `catalog`, once the repository variable `CATALOG_OPEN` is `1`.

## Fixing a published version

1. Start from the oldest supported line that has the fault, with a test that shows it.
2. Merge the fix there and publish it.
3. Bring the same fix to every newer line and to `dev`.

A fix of an older line is never marked as the newest release, so new users do not download it by mistake.

## Changelog

Every change people can notice gets a line in `CHANGELOG.md`, in English, Polish and German, in the same pull request. It says only what is in the package. A release without an entry in all three languages is refused.
