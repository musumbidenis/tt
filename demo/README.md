# The demo copy

A practice copy of The ARK (Academic Records Keeper) for showing trainers and students how it works. It runs the **same code** as the real app, at its own address, with its **own database** full of invented data. Nothing in it touches the real department, and the real app's data never appears in it unless the MIS Officer copies it in (**Copy the live data**, below).

- Staff app: `https://rvnp-attendance-demo.<subdomain>.workers.dev/`
- Student app: `https://rvnp-attendance-demo.<subdomain>.workers.dev/student`

Both show an orange **DEMO** tag beside the app name.

## What is in it

| | |
|---|---|
| Term | *Demo term*, started three weeks before the last reset (so it is week 4) |
| Classes | ICT L4CS-26SA, ICT L5CS-26SA and SB, ICT L6CS-26SA and SB: 5 classes of 20 students (invented names) |
| Units | 5 per class: CE, DDL, OHS, COM, ENT (L4); DBM, WD, OS, CNW, MAT (L5); FOP, NET, SAD, OOP, CYB (L6). Also PRJ (Project), taught to L5 streams A and B together: in the loading as *ICT L5CS-26SA, ICT L5CS-26SB* |
| Trainers | DEMO01 to DEMO26, all with the same trainer PIN. **DEMO01 is the HOD** (the facilitator's account), teaching only PRJ, to show a combined lesson. DEMO02 to DEMO26 teach one unit each: enough for 50 people as 25 pairs. |
| MIS Officer | Staff code `MIS`, with its own PIN |
| Registers | Two lessons a week for weeks 1 to 3 (L6 stream B's CYB only weeks 1 and 2, so the HOD's overview shows it behind). This week is left empty for the demo. |
| Also | CAT 1 and PRAC 1 marks for the first unit of each class, an L5 stream A DBM register waiting for the HOD's approval, a student waiting for the MIS Officer |

Students set up a phone by choosing a class and any name on its list. The HOD or MIS Officer can free a name again with **Manage → People → Students → Reset phone**.

## Running a paired demo

`demo/demo-day.html` (https://ark26.pages.dev/demo/demo-day) is a printable handout: up to 25 pairs on DEMO02 to DEMO26 (each pair its own unit), one partner the trainer and the other the student, then they swap; the facilitator shows the HOD (DEMO01) and MIS parts on the projector: approvals, all streams in a report, a combined lesson (PRJ) and moving a student a pair found in the wrong stream. Hold it on a weekday, after a `reset`.

## Commands

Run from the repository folder, signed in to Cloudflare once with `npx wrangler login`. Choose the PINs when you run the command: they are not stored in the repository.

```
python demo/demo.py setup  --pin 1234 --mis-pin 9876    # first time: database, deploy, fill
python demo/demo.py reset  --pin 1234 --mis-pin 9876    # wipe and fill again: before each demo
python demo/demo.py deploy                              # send the latest app code to the demo
```

- **Copy the live data** (`python demo/demo.py copy-live`) replaces everything in the demo with a copy of the real department's data, to try new work on real records. It only reads the live database, tells you how much it will copy, and asks you to type `COPY`.
  - **The demo then holds real staff and student records**. Do not share its address or use it for training or open demos until you have run `reset`, which puts the invented data back.
  - Staff sign in to the demo with their own live staff code and PIN. The DEMO01 to DEMO26 accounts are gone until a `reset`.
  - Left behind: student phones (set one up again to test the student app), notification addresses, queued e-mail, Google sign-ins, the Drive bridge and backup settings, and the server's own logs. Nothing done in the demo goes back to the live app.
  - Evidence records still point to the students' real files in Google Drive.
  - The free plan's daily write limit is shared with the live app, so the command stops if the copy would use a large part of it (`--large` goes ahead).
- **Reset** puts everything back as described above, with dates moved to the current week. Everyone has to sign in again. A trainer phone used in an earlier demo still holds that demo's registers and sends them back when it syncs, so tap **Profile → Erase this device** on demo phones before a reset, or use them in a private window.
- **Deploy** sends the app code to the demo. Every push to the `demo` branch does this by itself (Technical Documentation, 5.4); a push to `main` does not. It uploads a clean copy of the app files (never `_redirects`, which is for Cloudflare Pages and would break the demo's pages). Run `reset` after it if the database layout changed.

## Google, backup and notifications in the demo

- **Tools works** with a real college Google account. Files go to a separate folder, *The Ark (demo)*, in the trainer's Drive. For the office to open them, the demo Worker needs the secret `GOOGLE_CLIENT_SECRET` (the same value as the live Worker's).
- **POE evidence works** with real college Google accounts: the student partner's documents go to their own Drive and are shared with whoever connected Google on the demo trainer account. There is no backup: the demo has no Drive bridge, so **Manage → Backup** never runs.
- **Student notifications** are off (no notification keys).

Everything else (timetable, registers, Lesson QR check-ins, ID card scanning, reports, marks, approvals, absences, Manage) works as in the real app, online and offline.

## Cost

Stays on the free plan: one more Worker and one more D1 database (the free plan allows 10), in the same Cloudflare account.
