---
title: "Single sign-on"
description: "Let users sign in to Proval through your own OpenID Connect provider."
order: 9
---

Users can sign in through any OpenID Connect provider such as Pocket ID, Authelia, Authentik, Keycloak, or Zitadel. SSO works next to email and password until you choose to require it.

SSO appears in two places in the dashboard:

| Page         | Who uses it | What it does                                            |
| ------------ | ----------- | ------------------------------------------------------- |
| **Admin**    | Admins      | Set up the provider, allow new users, and require SSO   |
| **Settings** | Everyone    | Connect your own account to SSO and see if it is linked |

## Prerequisites

- Proval is running ([Quick Start](/docs/quick-start)) and you can sign in as an admin
- You can register a client in your identity provider
- The Proval server and your browser can both reach the identity provider

---

## Set up SSO

### Step 1: Register a client

1. Open the dashboard → **Admin** → **SSO** → **Set up SSO**
2. Copy the **Redirect URI** shown there
3. In your identity provider, create a confidential client with that exact redirect URI

The redirect URI looks like this:

```
https://<your-proval>/api/auth/oidc/callback
```

Use these values if your provider asks for them:

| Option                    | Value                                       |
| ------------------------- | ------------------------------------------- |
| **Flow**                  | Authorization code with PKCE (S256)         |
| **Client authentication** | `client_secret_basic`                       |
| **Scopes**                | `openid email profile`                      |
| **ID token signature**    | RS256. Shared secret HS256 is not supported |

<blockquote class="doc-warning">
<p><strong>Reverse proxy.</strong> Open the dashboard at its public URL during setup. Your proxy must send <code>X-Forwarded-Proto</code> and keep the original host, or send <code>X-Forwarded-Host</code>. Otherwise the provider rejects the redirect URI.</p>
</blockquote>

### Step 2: Connect in Proval

1. Fill in **Issuer URL**, **Client ID**, and **Client secret**
2. Click **Sign in with SSO to finish** and sign in with your provider

Proval saves the setting and connects your account only after that sign in works. A wrong value never replaces a working setup. The client secret is stored encrypted with `ENCRYPTION_KEY`.

The issuer URL is the address before `/.well-known/openid-configuration`.

### Step 3: Choose who can join

Turn on **Allow new users through SSO** if anyone your provider lets in should get a Proval account on first sign in. When it is off, only people who already have an account can sign in.

---

## Connect an existing account

1. Sign in with your password
2. Open **Settings** → **SSO** → **Connect**
3. Sign in with your provider

Your password keeps working, and the card shows **Connected**.

<blockquote class="doc-warning">
<p><strong>Connect before you sign in with SSO.</strong> If an existing user signs in with SSO first, Proval matches the account by verified email and removes its old password, sessions, and API tokens. Proval never verified who registered that email. Admins are never matched by email and always connect from Settings.</p>
</blockquote>

Admins can see who is connected in **Admin** → **Users**. Connected users have an **SSO** badge.

---

## Require SSO

**Require SSO** turns off passwords and password registration for everyone, admins included.

1. Check **Admin** → **Users** and ask everyone to connect first, especially other admins
2. Turn on **Require SSO** in **Admin** → **SSO**
3. Save the recovery key outside Proval. It is shown once
4. Click **I saved it, require SSO**. Everyone else is signed out

### Recover admin access

If you lose access to your identity provider:

1. Open the login page → **Recover admin access**
2. Enter an admin email, a new password, and the recovery key

This turns off **Require SSO**, so everyone who has a password can use it again. The recovery key works once. Connect SSO again from **Settings** afterwards.

---

## When someone leaves

Removing a user from your identity provider ends their dashboard access within 24 hours if they signed in with SSO. Their Proval password and API tokens keep working, so remove the user in **Admin** → **Users** too.

---

## Troubleshooting

| Message                                                      | What to do                                                             |
| ------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Could not reach the identity provider                        | Check the issuer URL and that the Proval container can reach it        |
| Your identity provider did not share an email address        | Allow the `email` scope for the client                                 |
| Your email address is not verified by your identity provider | Verify the email in your provider so it sends `email_verified` as true |
| No Proval account matches                                    | Turn on **Allow new users through SSO**, or register the user first    |
| This SSO account is already connected to another Proval user | Sign in as that user, or ask an admin to remove the unused account     |
| Admins connect SSO from Settings after signing in to Proval  | Sign in with your password, then connect in **Settings**               |
