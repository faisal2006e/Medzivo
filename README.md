![Medzivo](brand/medzivo-logo.svg)

# Medzivo

A clinic's electronic medical record: patients, appointments, consultations, prescriptions,
laboratory, documents, follow-ups, reports, printing on each doctor's own letter pad, and a portal
for patients. PostgreSQL, .NET 10 and React.

The product is **Medzivo**. Its code, database, IIS site and services keep the working name, MediCore.

| Folder | What is in it |
|---|---|
| `backend` | The API: `Domain`, `Application`, `Infrastructure`, `Api`, and the tests |
| `frontend` | The web app (`apps/web`) and the grid, export and theme packages, taken from Varnivo |
| `brand` | The logos, and `build.mjs`, which draws them and the app's icons |
| `infra` | The restore script, and `web.config` for IIS |

## Run it on your PC

You need the .NET 10 SDK, Node 24 and PostgreSQL 17.

1. Create a PostgreSQL user that may create databases, and put its connection string in
   `backend/src/MediCore.Api/appsettings.Development.json`. The file as it stands expects port 5544.
2. Install the web app's packages, once:
   ```powershell
   corepack pnpm --dir frontend install
   ```
3. Start the API. It creates the database, its tables and the starting lists by itself:
   ```powershell
   dotnet run --project backend/src/MediCore.Api --launch-profile http
   ```
4. Start the web app and open http://localhost:5173:
   ```powershell
   corepack pnpm --dir frontend dev
   ```

**The first sign-in** is `admin`, with the password under `Seed:SuperAdmin` in
`appsettings.Development.json`. You choose a new password. Then add the staff (Users), the doctors
(Doctors, each linked to their user) and the letter pads.

**The authenticator app** (a code from the phone after the password) is built, and switched off for
now: `Security:Authenticator:Enabled` in `backend/src/MediCore.Api/appsettings.json`. While it is off
the password alone opens the admin portal and every clinic. Set it to `true` and restart the API to
bring it back (on a server, `Security__Authenticator__Enabled` on the application pool does the same,
and updates keep it). The admin portal then asks everybody for it, a clinic asks the roles that
manage accounts or settings, whoever had one before goes on using it, and those who had signed in
without their code sign in again.

A letter pad can print prescriptions in two columns and write them in Urdu as well as English: *Letter pads*,
open the pad, *Document text*. The Urdu is suggested from a fixed list of phrases (`features/prescriptions/urdu.ts`);
wording it does not know gets no suggestion. The doctor checks it before signing.

The patient portal is at `/portal`. A patient gets in once their consent is recorded and somebody
gives them access from their record.

## One clinic, or many

`Platform:Mode` decides:

- **`Single`** (the default): one clinic, one database. Nothing else to set up. **There are no
  scheduled backups in this mode**: back the database and the two storage folders up yourself.
- **`Multi`**: many clinics, each with an address and a database of its own, and an admin portal at
  `admin.<domain>` for creating clinics, storage and backups. A single clinic that wants scheduled
  backups should use this mode too.

To try it on your PC, start the API with `--launch-profile clinics` and open
http://admin.localhost:5173. The first owner's email and password are in
`backend/src/MediCore.Api/Properties/launchSettings.json`. A clinic with the code `demo` is then at
http://demo.localhost:5173.

### The website, sign-up and payments

In `Multi` mode the bare domain is Medzivo's public website. Its words are in
`frontend/apps/web/src/features/public/content.ts`; its prices are the portal's Plans. Clinics sign in at
their own address, and `app.<domain>` helps people find it.

- **Sign-up** is off until you switch it on in the portal: set up Email, send yourself a test, switch it on,
  then *Settings*, *Let anyone sign up for a clinic*. A clinic is created only when the person opens the
  link they were emailed.
- **Payments** are by bank transfer. Add your account under *Payments* and show it to clinics. A clinic sends
  its slip from *Settings*, *Subscription*. Check your bank statement, then accept: that records the
  payment and moves the clinic's plan and dates.

To try sign-up on your PC without sending email, run `corepack pnpm dev:mail` in `frontend`, give the portal's
Email page host `127.0.0.1`, port `5025` and no security, and read the messages at http://127.0.0.1:5026.

## Pictures and documents

They are kept in `Storage:Root` (the logo and letter-pad pictures, which anybody at the clinic's
address may load) and `Storage:PrivateRoot` (patients' photos and documents, which only the API
hands out, by a link that lasts five minutes). In `Multi` mode the admin portal can move them to
Amazon S3 or a service that speaks S3.

## Backups

In the admin portal, under Backups: choose a schedule and a destination (an S3 bucket, Google Drive
or OneDrive). Each run takes the platform database, every clinic's database, and the files kept on
this server; each database is read back before it counts as done. Set `Backups:Folder` and
`Backups:PgBin` (the folder with `pg_dump`) on the server.

To check that a backup restores, without touching anything live:

```powershell
.\infra\restore-backup.ps1 -File D:\demo.dump
```

To put one in place of a live database, and to restore the files with it, see
`Get-Help .\infra\restore-backup.ps1 -Full`. It keeps what it replaces.

## Put it on a server

1. Build a release, with the web app inside it:
   ```powershell
   dotnet publish backend/src/MediCore.Api -c Release -p:BuildSpa=true -o C:\MediCore\app
   ```
2. For IIS, copy `infra/iis/web.config` over the one in that folder, and make a site with an
   application pool of its own ("No Managed Code"). The ASP.NET Core 10 Hosting Bundle must be
   installed.
3. Give the settings as environment variables of that application pool, never in a file:

   | Setting | |
   |---|---|
   | `ConnectionStrings__Default` | The database |
   | `Jwt__SigningKey` | Long and random. It also protects saved secrets, so keep it safe and do not change it |
   | `Seed__SuperAdmin__Password` | The first administrator's password, for the first start |
   | `Storage__Root`, `Storage__PrivateRoot` | Folders outside the application's own |
   | `Backups__Folder`, `Backups__PgBin` | For backups |
   | `Platform__Mode`, `Platform__BaseDomain`, `ConnectionStrings__Platform`, `Platform__SeedAdmin__Email`, `Platform__SeedAdmin__Password` | For many clinics |

4. Serve it over https. With many clinics, the certificate must cover `*.<domain>`.

Migrations are applied when it starts.

### The live server

- The app is in `C:\inetpub\medicore` (IIS site and pool `MediCore` / `medicore`). Its data is in `C:\MediCore`:
  pictures, private files, logs, backups and `secrets.json` (administrators only; keep a copy somewhere safe).
- The database is a PostgreSQL service of its own, `MediCore-PostgreSQL`, on port 5545, reachable from this server only.
- To put a new version live. It backs up every database and IIS's configuration first, keeps
  one clinic or many as the site is now, and puts the version from before back if the new one does not start:
  ```powershell
  powershell -ExecutionPolicy Bypass -File infra\iis\Deploy-MediCore.ps1 -Domain medzivo.net
  ```
- To change the live server from one clinic to many, once. Get the certificate for `*.medzivo.net` first: the first
  script asks for a Cloudflare token that may edit medzivo.net's DNS. Cloudflare must also send `*.medzivo.net` here
  (an A record named `*`):
  ```powershell
  powershell -ExecutionPolicy Bypass -File infra\iis\Get-MediCoreWildcardCertificate.ps1 -Domain medzivo.net
  ```
  ```powershell
  powershell -ExecutionPolicy Bypass -File infra\iis\Deploy-MediCore.ps1 -Domain medzivo.net -ManyClinics -ClinicCode nsic -ClinicName "Nawaz Sharif Institute of Cardiology" -OwnerEmail you@example.com
  ```
  The clinic keeps its database. It starts on the first plan with a trial, so choose its plan and paid-until date in
  the portal straight away. The portal's first password is in `C:\MediCore\portal-owner.txt`; delete it after signing in.
  Afterwards cancel the old `MediCore medzivo.net` renewal in win-acme, or it will put the one-clinic certificate back.
  `-OneClinic` goes back.
- To get the https certificate for one clinic, once, after the domain points at the server. It renews by itself:
  ```powershell
  powershell -ExecutionPolicy Bypass -File infra\iis\Get-MediCoreCertificate.ps1 -Domain medzivo.net -ServerAddress 188.191.96.11
  ```
- The database, pictures and private files are backed up every night at 2 am in Pakistan.

`infra/iis/Backup-MediCore.ps1 -Install` schedules the nightly backup of the live copy: every day at 2 am in Pakistan,
to `C:\MediCore\backups`, keeping 30 days. `C:\MediCore\logs\backup.log` has a line for each run. It covers every
database on the live server, so with many clinics the platform and each clinic too. Nothing is copied off this server.

## Checks

```powershell
dotnet test --solution backend/MediCore.slnx
```
```powershell
corepack pnpm --dir frontend test
```

The backend's tests make and drop their own databases on the server named by `MEDICORE_TEST_DB`
(port 5544 on this PC unless it is set). After changing a DTO, run `corepack pnpm --dir frontend types`.

## Not built yet

- Phase 3 of the specification: sharing records between clinics, AI-written documentation, and links
  to outside laboratories.
- Deleting clinical records after a set time. Nothing is ever removed automatically.
- Messages to patients. Their email and SMS choices are recorded, but no reminders are sent.

## Left to the server

The database and the storage folders are not encrypted by MediCore itself. Keep them, and the backup
folder, on an encrypted disk (BitLocker) or in encrypted storage. Passwords are hashed, and the keys
of storage and backup services are encrypted before they are saved.
