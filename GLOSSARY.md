# Convex SolidJS

Core vocabulary for the generic SolidJS integration with Convex, its swappable authentication architecture, and optional route guards.

## Language

**Backend Auth State**:
The three-state per-client status (loading, authenticated, or unauthenticated) reflecting whether the Convex deployment has verified the active token for the current session, as distinct from **Identity Provider** sign-in state.
_Avoid_: Auth state, auth-state, login state, Clerk state

**Identity Provider**:
An external or native authentication system (such as Clerk, WorkOS AuthKit, or Convex Auth) that establishes client identity and supplies credentials to the **Auth Bridge**.
_Avoid_: Auth provider, IdP, backend auth

**Auth Bridge**:
The provider-agnostic integration boundary that translates an **Identity Provider**'s reactive state and **Token Fetcher** into the **Backend Auth State** on a Convex client.
_Avoid_: Auth wrapper, Clerk bridge

**Auth Adapter**:
A thin provider-specific integration that adapts a particular **Identity Provider** to the **Auth Bridge** contract.
_Avoid_: Auth plugin, auth provider

**Token Fetcher**:
An asynchronous callback supplied to the **Auth Bridge** that returns a valid access token or `null` when no authenticated session is available, and rejects on transient retrieval failures so the **Auth Bridge** can notify `onAuthError` and schedule bounded recovery; it honors a forced-refresh signal to bypass cached credentials.
_Avoid_: Token getter, JWT callback

**Session Key**:
An optional opaque discriminator combining user and tenant identity (such as user ID, organization ID, and role) supplied to the **Auth Bridge** so account or tenant switches force re-authentication while ordinary token rotation leaves it unchanged.
_Avoid_: Org ID, tenant token, cache key

**Token Storage**:
A persistence contract used by the Convex Auth **Auth Adapter** to store and restore an access token and rotating refresh token across page loads.
_Avoid_: LocalStorage wrapper, session cache

**Route Guard**:
A client-side navigation policy that evaluates authentication and **Access Checkers** to control route access and redirects; it is a UX boundary, not a security boundary (Convex functions enforce authorization).
_Avoid_: Auth middleware, page protector

**Access Checker**:
A reactive check supplied to a **Route Guard** that evaluates roles, permissions, or features against an **Identity Provider** or external entitlement system, reporting both loading status and access decisions.
_Avoid_: Auth check, role hook, Clerk `has`
