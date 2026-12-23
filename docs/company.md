# Company accounts

People sign in with the account of their firm, and the firm decides who has access. Only somebody with every permission can open **People → Company accounts**.

## Signing in

| System | What you need from it |
| --- | --- |
| Google Workspace | client ID and secret of an OAuth web application |
| Microsoft Entra ID | tenant ID, client ID and secret of an application |
| Any system with OpenID Connect, such as Keycloak, Okta or Authentik | issuer address, client ID and secret |
| SAML 2.0 | sign-in address, issuer and certificate |

1. Choose the system, fill in the form and save.
2. Copy the addresses shown at the top into the system of the firm.
3. Try signing in with another browser before you turn passwords off.

Rules that apply to every system:

- Only addresses in the domains you list are let in. An account here with the same address is joined with the one of the firm.
- A new person can get an account by themselves, with the role you choose. Lines such as `Editors = editor` give roles by groups, checked at every sign-in.
- **Company accounts sign in only through the company** turns off their passwords. Administrators keep theirs, so that a failure of the other system does not lock you out.
- Signing in always starts on this site. A SAML answer nobody asked for is refused.

## When somebody leaves

| Way | How soon the access ends |
| --- | --- |
| SCIM | at once, when the system of the firm sends the change |
| OpenID Connect with refresh tokens | within a minute: the site asks the system about people who are signed in |
| Back-channel logout | at once |
| SAML alone | when the session ends, so set its length in **Settings → Security** |

If the system does not answer, people who are signed in may work for 15 minutes.

SCIM 2.0 works at `/api/scim/v2` with the key from the second tab. It covers users and groups. An account removed in the firm is switched off here, so its texts keep their author. The last administrator cannot be switched off.

## Passwords and sessions

**Settings → Security → Passwords and sessions by role** sets the shortest password, how often it has to change, the longest session and the time after which an idle person is signed out. Stricter rules reach people who are already signed in.

## The log

Every entry of **People → Event log** is sealed together with the one before it, within a minute. **Check the seals** finds entries that were changed, added or taken out. The seal is made with the key of the installation, so access to the database alone is not enough to forge it. Somebody who controls the whole server could still make the log again, so for a strong proof send it elsewhere:

- **Download the whole log** gives JSON, one entry in each line,
- **Settings → Data retention → Send the event log to an address** posts new entries every minute, signed in the header `X-Pressa-Signature`.
