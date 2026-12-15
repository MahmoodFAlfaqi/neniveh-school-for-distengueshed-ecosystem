# Admin Account Setup

No password, sign-up code or class access code is written in this repository.
They live only in the server's settings (for example Render's Environment tab) and in the database.

## Server settings

| Setting | Needed? | What it does |
|---|---|---|
| `DATABASE_URL` | Required | PostgreSQL connection string |
| `SESSION_SECRET` | Required in production | Signs session cookies. The server refuses to start in production without it. Use a long random value. |
| `ADMIN_DEFAULT_PASSWORD` | First start only | Password given to the two built-in admin accounts when they are first created. Changing it later does not change existing accounts. |
| `ADMIN_REGISTRATION_CODE` | Optional | Code needed to create a new admin account. Use a different value from `ADMIN_DEFAULT_PASSWORD`. If it is not set and the owner has not set a code on the Admin page, admin sign-up is closed. |
| `PUBLIC_BASE_URL` | For password reset | The site's public address, for example `https://your-site.onrender.com`. Used for the link in reset emails. |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | For password reset | Sends reset emails |

## Built-in admin accounts

On start, the server creates two admin accounts if they do not exist yet (see `server/seed-admins.ts`),
using `ADMIN_DEFAULT_PASSWORD` as their first password. If that setting is not set, they are not created.

**Change both passwords in Settings → Change Password right after the first sign-in.**

## Owner

- The **first admin who signs in** becomes the **owner**, shown with a crown badge on the Admin page.
- Only the owner can promote students to admin, demote admins, delete admin accounts, change other admins' classes,
  hand over the admin role, switch the site mode and change the **admin sign-up code**.
- Once the owner sets an admin sign-up code on the Admin page, it is stored hashed and replaces `ADMIN_REGISTRATION_CODE`.
- Handing over the admin role also hands over ownership. The owner account cannot be demoted or deleted.

## Class access codes

Each grade and class gets a random access code when the scopes are first created on an empty database.
Admins can see and manage them on the Admin page. Admins open every grade and class without codes.

## Admin classes

- The **Admin Accounts** card lets you give any admin (including yourself) a grade and class, or "No class".
- The **Student Accounts** list lets you move a student to another class. Students cannot change their own class.

## Handover vs. promotion

- **Handover**: transfers admin privileges to another user and demotes you to student.
- **Promotion**: grants admin privileges to a student while you remain an admin.
- Both are owner-only.

## Security notes

- All passwords are hashed with bcrypt before storage.
- Check the admin list on the Admin page from time to time for accounts you do not recognise.
