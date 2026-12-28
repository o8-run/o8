# Security

## Report a problem

Open a [private report](https://github.com/o8-run/oper8/security/advisories/new) on GitHub. Please don't open a public issue for it.

## What oper8 protects

oper8's server runs on your computer as you. It starts agents and terminals with your permissions, so it is not a sandbox.

What it guards is who can connect to that server:

- A browser or another computer needs a pairing link, which works once.
- Each connection gets a set of permissions and cannot raise them.
- A connection with every permission can do anything your account can. Pair only devices you trust.
- You can remove a connection in Settings, and it stops working at once.

A way to connect without pairing, to do more than a connection was given, or to keep working after it was removed is a security bug. An agent doing what its permission mode allows is not.

[Environment auth](./docs/internals/04_environment-auth.md) explains how this is built.
