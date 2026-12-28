# Security

Report a vulnerability through **Security → Report a vulnerability** in this repository. Do not open a public issue. Describe the version, the steps and the effect.

Fixes are made for the newest release. Sites installed from a package see them on the Updates screen and can install patch releases automatically. Every package is signed, and the signature is checked before any file changes.

The panel asks for the published advisories of this repository every day. When the installed version has a known flaw, every administrator sees it on each screen and the owner gets a message, apart from the usual news about versions.

A package carries a signed list of its files, and the site compares itself with it every day. It also holds a list of the components it is made of (`pressa-app/app/sbom.cdx.json`, CycloneDX). The same list comes with each release as `.cdx.json`, signed like the packages.

Every change is searched for keys and passwords, together with the whole history of the repository (`node scripts/secrets.ts`).
