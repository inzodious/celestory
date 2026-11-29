# Security policy

## Reporting a vulnerability

Please report security problems privately through GitHub: open the repository's **Security** tab and select
**Report a vulnerability**. Don't open a public issue, pull request or discussion for it.

Include what you found, the version or commit, your operating system, and the steps or a file that shows the
problem. Remove any real business data from sample files before you attach them.

You can expect an acknowledgement within a week. Celestory is maintained by one person, so a fix may take longer; the
report stays private until a fix is released or we agree to publish it.

## Supported versions

Celestory has no published releases yet. Security fixes go to the `main` branch; once releases exist, the latest release
receives them.

## Scope

In scope:

- The desktop app: a report, query or file that reads or writes files outside the folders you opened or allowed,
  reaches a network source without asking, runs code outside the code visual's sandbox, or leaks stored credentials.
- Celestory Server (`server/`): sign-in, sessions, access to private dashboards, the admin console and uploads.
- Published dashboards: script running outside the viewer, or data a dashboard did not publish.

Out of scope:

- Native DuckDB queries reading other files by absolute path: a known limitation, documented in
  [Credentials and privacy](docs/connect-and-transform/credentials-and-privacy.md).
- Data a dashboard publishes on purpose: anyone who can open a published dashboard can read its data.
- Problems in Power BI, Microsoft services or other third-party software. Report those to their owners.
