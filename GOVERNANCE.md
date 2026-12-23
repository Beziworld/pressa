# Who decides, and what happens if nobody does

## Now

Pressa is made by [Beziworld](https://beziworld.eu), which looks after it. One person publishes releases now. That is a weak point of the project, and the way out of it is described below.

- What comes next is in the [roadmap](ROADMAP.md). Beziworld decides about the order, and votes on ideas weigh in it.
- A change of code goes through a pull request with passing tests, whoever writes it. The person who maintains the project decides about taking it in and gives a reason when the answer is no.
- What must not break within 1.x is written in [Compatibility](docs/compatibility.md). Nobody may take that back quietly: such a change needs a new major version.

## What is free stays free

Pressa is published under the MIT licence with all of its functions.

1. A function that is free today will not become paid, and will not move to a paid edition, plugin or service.
2. The code contains no lock that a payment opens, and no limit of entries, languages, people or sites.
3. Services that cost money are always somebody else's, such as a translation service, a payment operator or a courier. They are off until the owner of a site chooses them, and Pressa takes no share.

A paid service made by Beziworld, such as help or looking after a site, may exist next to the project. It may not take anything away from it.

## If the project stops

A site that runs keeps running. It needs no account, no licence check and no server of ours. Without us it loses only new versions, the catalogue of plugins and news about flaws.

- **The code** is here with its whole history. Anybody may copy it, change it and publish it under a name of their own.
- **Updates** are accepted only with our signature, and the key to check it is a part of the code. Whoever carries the project on puts their key in `src/core/updates.ts` and publishes a version that owners install by hand once. After that, updates work as before.
- **The content** leaves in several ways: plain HTML for any server, a file WordPress reads with its own importer, packages for another Pressa, REST and GraphQL, and an ordinary database.

If Beziworld decides to stop, it will say so in this repository first, and the repository will stay public.

## Becoming a maintainer

Somebody whose changes have been taken in for some time, and who helps others with theirs, can be invited to look after a part of the project: a plugin, a theme, a language, the documentation. The right to publish releases comes last, together with going through a release and a security fix side by side with the present maintainer.
