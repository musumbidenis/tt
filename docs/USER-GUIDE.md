# The ARK — User Guide

**The ARK: Academic Records Keeper.** The RVNP ICT Department's system for attendance, marks and POE evidence.
Applies to app version 4.18 (server 6.5, Drive bridge 1.4.2). The screenshots show an invented demo department.

The ARK is two apps that work on any phone, tablet or computer with a modern browser:

| App | Address | Who uses it |
|---|---|---|
| **The ARK** (staff app) | https://ark26.pages.dev/ | Trainers, HODs and the MIS Officer |
| **Student-POE** (student app) | https://ark26.pages.dev/student | Students |

Both apps keep working with **no internet**. Everything you do is saved on the device straight away and sent to the college database the next time the device is online.

---

## Contents

1. [Getting started](#1-getting-started)
2. [Finding your way around](#2-finding-your-way-around)
3. [Trainers: marking attendance](#3-trainers-marking-attendance)
4. [Lesson QR codes and ID cards](#4-lesson-qr-codes-and-id-cards)
5. [Reports: the term register](#5-reports-the-term-register)
6. [Marks (continuous assessment)](#6-marks-continuous-assessment)
7. [POE evidence: reviewing students' work](#7-poe-evidence-reviewing-students-work)
8. [Absences (HOD and MIS Officer)](#8-absences-hod-and-mis-officer)
9. [HOD tasks](#9-hod-tasks)
10. [MIS Officer tasks](#10-mis-officer-tasks)
11. [Your Profile](#11-your-profile)
12. [Students: the Student-POE app](#12-students-the-student-poe-app)
13. [Working offline and keeping data safe](#13-working-offline-and-keeping-data-safe)
14. [Troubleshooting and questions](#14-troubleshooting-and-questions)
15. [Asking for a change to a screen](#15-asking-for-a-change-to-a-screen)

---

## 1. Getting started

### 1.1 Install the app on your phone

Do this once, **while you have internet**.

**Android (Chrome, Edge or Samsung Internet)**
1. Open the app's address (see the table above).
2. Open the browser menu (**⋮**) and choose **Add to Home screen** or **Install app**.
3. From now on, open The ARK from its icon on the home screen.

**iPhone or iPad (Safari)**
1. Open the address in **Safari**.
2. Tap **Share**, then **Add to Home Screen**.
3. Open the app from the Home Screen from now on.

Installing matters: the browser then keeps the app's data permanently, and on iPhones it is the only way to get notifications.

### 1.2 Sign in (staff)

1. Open The ARK. Tap your name if you have used this device before. If not, type at least 3 letters of it in **Search your name** and tap your profile.
2. Enter your PIN on the number pad and tap **✓**. Use the PIN the MIS Officer gave you, or the department's **first-time PIN** if you have not chosen your own yet.
3. The first time, the app asks you to **choose your own PIN**: 4 to 8 digits. Easy PINs such as `1234`, `0000` or `9876` are refused.
4. Your classes and class lists download straight away. After that, marking works with or without network.

| Good to know | |
|---|---|
| Wrong PINs | Five wrong PINs in a row lock that staff code for 15 minutes. |
| Signed out everywhere | If the MIS Officer resets your PIN or switches your account off, you are signed out on every device. Nothing saved on the device is lost: sign in again and it carries on. |
| Your name does not show | Tap **Use staff code** and type your code, for example `ICT020`. |
| Shared device | Your name stays on the sign-in screen after you sign out. To take it off, tap it, then **Remove from this device**. |
| Changing your PIN | **Profile → Change PIN** at any time. |
| Forgot your PIN | Only the **MIS Officer** can reset a PIN. |


<p align="center">
<img src="images/staff-signin.png" width="280" alt="The sign-in screen">
</p>

### 1.3 Who can do what

| Role | What they can do |
|---|---|
| **Trainer** | Mark registers for the classes and units in their loading (also offline). Add a student who is not on the list. Show a lesson QR code and scan students' QR IDs. Enter marks. See, export and submit their units' term registers. Review the POE evidence students send for their units. |
| **HOD** | Everything a trainer can do for their own units, plus: approve or return term registers, see every class's register, the department overview and the Absences list, move a student a trainer found in the wrong stream, unlock a register or marks from a term that has ended, and add classes with their units, trainers and students. |
| **MIS Officer** | Set up the term, upload the trainer loading and class lists, add classes with their units, trainers and students, approve students added by trainers, manage staff, PINs and roles, draft verification panels and give out class-units to verify, see the Absences list, unlock ended terms, connect Google Drive, and archive or delete classes. |
| **Internal Assessment Officer** | See every class's POE evidence, term registers, CAT registers and marks (read only: approving and returning evidence stays with the trainer and the HOD). Draft verification panels, give out class-units to verify, follow every verification, and add students to a sample. |
| **External Assessment Officer** | A visitor account with an end date, made by the MIS Officer. Sees only the class-units given to them for external verification, and only the students in their sample, once the panel has finished. Records their own checks and result, and can ask for more students. The account stops working after its end date. |

One person can hold several roles, for example an HOD who also teaches.

### 1.4 Practising on the demo copy

There is a separate **demo copy** of both apps for training sessions. It works exactly like the real app but holds only invented classes, students and registers, so you can try anything (mark, scan, approve, reset) without touching real records. Your trainer or the MIS Officer gives you its address, a demo staff code (DEMO02 to DEMO26 for trainers, DEMO01 for the HOD, or MIS) and the PIN. Students choose any name on a demo class list.

- Both demo apps show an orange **DEMO** tag beside the app name. If you see it, nothing you do counts.
- The demo is wiped and filled again before each training session.
- For a training session in pairs (one partner the trainer, the other the student, then swap), use the handout at https://ark26.pages.dev/demo/demo-day.

---

## 2. Finding your way around

### 2.1 The tabs

| Tab | Who sees it | What it is for |
|---|---|---|
| **Attendance** | Trainers and HODs | Choose a lesson on the weekly timetable and mark the register. |
| **Reports** | Everyone | Term registers (Attendance) and marksheets (Marks). |
| **POE** | Everyone | Students' evidence: review, approve or return (By unit, By student), and the panels' **Verification**. |
| **Tools** | Trainers, HODs, the MIS Officer and the Internal Assessment Officer | Learning plans, session plans, CATs and practical assessments: upload, check and approve. |
| **Absences** | HOD and MIS Officer | Students who have missed more lessons than the limit you set. |
| **Manage** | HOD and MIS Officer | What is waiting, approvals, class units, students, staff, class lists, and the set-up of the system. |
| **Profile** | Everyone | Your PIN, how attendance is counted, class lists, backups. |

**If you teach and also hold another role** (HOD, MIS Officer or Internal Assessment Officer), a **Trainer / Admin** switch is at the top, beside Online. It shows only when you have units in this term's loading.

- **Trainer**: only your own units, students, evidence, marks and Tools, as any trainer sees them. Take attendance here.
- **Admin**: the whole department, with Manage and approvals.

The app remembers your choice on each device. Switching works without internet, and nothing you saved is lost.

The **Tools** tab keeps a trainer's plans and papers. It opens on **To do**: papers returned to you, papers ready to send, and what is still missing. **Waiting** shows what is with the Assessment Officer, and **All units** shows each unit with its **Plans**, **CATs** and **Practical Assessments**. If you also hold another role, your own work is in the **Trainer** view (the switch at the top).

To add something, tap a line in To do, or **Add a document**:

- **Learning plan**: choose the file. It is saved straight away.
- **Session plans**: tap a week and choose its file. Weeks with a tick are in. Plans need no approval.
- **CATs**: CAT 1, CAT 2, CAT 3 and, only if needed, the Supplementary CAT, each made of a **Candidate Tool** (the questions) and an **Assessor Guide** (the answers and marks).
- **Practical Assessments**: Practical Assessment 1, 2 and 3, each made of a **Practical Assessment Tool** (the tasks) and an **observation checklist**.

For a paper, the app asks one question at a time: the classes that sit it, the file, the time allowed, the resources (practical assessments) and any extra instructions. Upload **only the questions** (PDF, Word or photos, up to 20 MB): the app makes the cover page, and each class gets its own finished file. Look through the finished paper, then **Save**. The arrow at the top **downloads** it to print.

The first time, tap **Connect Google** and choose your college account. Files are kept in your own Drive, in **The Ark / Teaching Tools / the term / the unit**.

When both parts are in, tap **Send to the Assessment Officer**. The paper then shows each step, up to the approval. **Take it back** works until the officer decides. If you change a paper after it is sent or approved, you send it again.

The Internal Assessment Officer finds the papers under **To check**. **Start checking** opens the first: read both parts, then **Approve**, or **Return** it with a note. The next paper follows.

Only you, the HOD, the Internal Assessment Officer and the MIS Officer can open your papers, and an external assessor only while they have been given access. Students never can. The files also appear by themselves in your Trainer POE.

A **red dot** on a tab shows how many things are waiting for you (evidence to review, students over the absence limit, requests in Manage).

On a **phone** the tabs run along the bottom of the screen. If you have more than five tabs, the last button is **More**: tap it for the rest, including **Profile**. The phone's **Back** button returns to the tab you were on before. On a **computer or a tablet held sideways** they become a side bar on the left.
<p align="center">
<img src="images/desktop-register.png" width="760" alt="The staff app on a computer, with the side bar and the term register">
</p>

<p align="center"><em>On a computer: the side bar, and a term register in sheet view.</em></p>



The header shows **The ARK**, your name, and whether the device is **Online** or **Offline**.

### 2.2 The tabs, the line and the "?"

Every screen is laid out the same way:

- **Tabs at the top.** Where a screen has more than one view, they are in a row at the top, for example **Attendance**, **Marks**, **Analysis** and **Absences** in Reports. A green line marks the one you are on. On a phone some names are shorter: **Term** (Term and classes), **Trainers** (Trainer POE), **Stats** (POE stats) and **Verify** (Verification).
- **One line says what you are looking at**, for example *L6CS-25S - FOP - All streams*. Tap it to change the class, unit, week, sorting and any other choices, then tap **Done**. A choice that is not the usual one, such as *Below 75%*, is added to the line.
- **?** explains the screen. It shows only where there is something to explain.
- **The round arrow** loads the screen again.

The app opens on the class and unit you chose last on that device. In this guide, "choose the class and unit" means tapping the line.

### 2.3 Finding things in a list

Every list, in both apps, works the same way:

- **The box** searches as you type. Tap it to see what you can filter by, such as class, unit or trainer, and tap one to use it. What you chose stays in the box: tap its **×** to take it out. One with an arrow is always chosen (the class and unit of a register, for example): tap it to choose another.
- **The coloured line** shows how the list is divided, for example *Below 75%*, *To review* or *Absent*, with how many are in each. Tap a label to see only those; tap it again to see all.
- **Above the list** are how many are shown, **Clear** when something is filtered, and the order, for example *Newest first*. Tap the order to change it.

### 2.3a Doing things to several at once

Lists with a tick box on each row let you choose several and act on them together: registers and marksheets to approve, POE evidence, new students, the students of a class, staff, student phones, units and saved registers.

- **Tick the rows.** The box beside the count ticks everything shown on the page.
- **A bar opens at the bottom** with how many are selected and what you can do. **Select all 34** adds the ones on the other pages. **×** clears the selection.
- **Searching or filtering keeps your selection.** The bar then says, for example, *6 not in view*: tap it to see exactly what is selected, and **Back to the list** to return.
- **Deleting and rejecting** are behind the three dots, in red. Where deleting or resetting is the only action, it is the red button on the bar.
- **You are asked once**, with the names, what will happen, and your PIN or a note where one is needed.
- If some could not be done, they are listed with the reason and stay selected, so you can try again.
- **Undo** shows for a few seconds after withdrawing or restoring students, switching staff off or on, and setting unit types. Approvals, resets and deletions cannot be undone.
- One list at a time: ticking a row in another list starts a new selection.

### 2.3b Tables

All tables behave the same way:

- **An arrow at the end of a row** means the row opens. A down arrow opens it in place; any other opens its page or window.
- **On a phone** a table keeps its main columns, and the rest shows as small text under the first one.
- **30 rows to a page.** Use **‹ Previous** and **Next ›**, or choose 10, 25, 30, 50 or 100 rows under the table.
- **Sort** by tapping a column heading; tap it again to reverse. Or tap the order above the list.
- **Exports** (Excel and PDF) always contain every row that matches your filters, not just the page on screen.

---

## 3. Trainers: marking attendance

### 3.1 Choose the lesson

Open **Attendance**. To delete a register made by mistake, tap **Delete registers** under the button that opens the register.

Tap the line at the top to choose these:

1. **Class** and **Unit**: only the ones in your loading are offered.
2. **Week**: starts on the current teaching week, written like *Week 5 - Oct 5* (the Monday).
3. Stay on the **Lesson** tab. For a CAT or practical, see [3.1a](#31a-cat-attendances).
4. **The timetable** shows the week: the five days run down the side and the six lessons run across the top. On a phone it shows **one day at a time**: tap a day at the top, morning lessons are on the left and afternoon ones on the right. A green dot marks a day that already has a register.

   | Lesson | Time |
   |---|---|
   | 1 | 7:30 - 9:00 |
   | 2 | 9:00 - 10:30 |
   | 3 | 10:30 - 12:00 |
   | Lunch | 12:00 - 13:00 |
   | 4 | 13:00 - 14:30 |
   | 5 | 14:30 - 16:00 |
   | 6 | 16:00 - 17:30 |

5. **Tap the slot** where the class was. It turns green.
   - For a **double**, tap the next slot as well (both in the morning, or both in the afternoon).
   - Slots already marked show **Marked** (or **Double**, or the CAT's name) with the number present. Tap one to open that register again.
   - A slot used by another class or unit shows its name in small letters.
   - Days that have not come yet cannot be chosen.
6. Tap **Open register**.

**Classes taught together (a combined lesson).** A row under the class and unit lists the classes you can mark on one register:
- **Streams in this lesson**: you teach the same unit to more than one stream of a class (for example *ICT L6CS-26S-A* and *-B*). Tick the streams you are teaching in the same slot.
- **Classes in this lesson**: the loading has this unit taught to classes together (written with a comma, for example *ICT L6ICT-26J, ICT L6ICT-26M-CT*). Those classes **start ticked**; untick one for a lesson taught to one class only.

The class you chose is always ticked. Choose the slot and tap **Open register**.
- One register opens with every ticked stream's students, each with a small stream letter (**A**, **B**) next to their name. Mark it as usual.
- Each stream or class still keeps **its own register**: every student is saved on their own class's register, and reports, HOD approval and the department overview stay per class.
- What you tick is remembered for those classes and that unit on this device.
- Opening that slot again from either stream opens the combined register.
- **Add student** asks which stream the student belongs to.
- If one of the streams already has a register in that slot, or already has 5 lessons that week, the app tells you which stream; untick it or choose another slot.

<p align="center">
<img src="images/mark-timetable.png" width="280" alt="Choosing a lesson on the weekly timetable">
</p>

<p align="center"><em>Two lessons already marked; stream B ticked for a combined lesson; a free slot chosen, ready to open.</em></p>

**Rules the timetable follows**

- A unit can have up to **5 lessons a week**; a double counts as two.
- Only the term's **12 teaching weeks** can be marked (break weeks are skipped).

**Repeat a slot every week.** After choosing a lesson slot, tick **Repeat every Wednesday at 7:30** (for example). From then on, whenever you reach a week where that slot has no register yet, it is already chosen: just tap **Open register**. Untick it to stop. This is kept on the device you set it on.

### 3.1a CAT Attendances

Use the **CAT Attendances** tab for CATs and practicals, in any teaching week.

1. Choose the class and unit on the line at the top.
2. **Title**: CAT 1, 2 or 3, Supplementary CAT, or Practical 1, 2 or 3 Attendance.
3. **Date done**: today is filled in. Choose an earlier date if the CAT is already done.
4. Tap **Open register** and mark it like a lesson.

The ones already taken are listed below; tap one to open it. If some students sit the CAT on another day, use the same title with that date.

### 3.2 Mark the register

| Action | How |
|---|---|
| Mark one student | Tap **P** (Present), **A** (Absent), **L** (Late) or **E** (Excused). Each tap is saved at once. |
| Mark everyone | **All present** or **All absent**. Tapped it by mistake? Tap **Undo** in the message at the bottom within 8 seconds. |
| Find a student | Type in the search box (name or admission number). |
| See only the absent | Tap **Absent** under the coloured line; the same for Present, Late and Excused. |
| Change the order | Tap the order above the list: by name, by admission number, or absent first. Your choice is remembered. |
| Long classes | 30 students to a page, each with a serial number (S/N). |
| Notes | Type what was covered or any remarks. |
| Finish | **Save register**, then **Close**. On a phone, **Back** at the top (or the phone's Back button) also returns to the timetable. |

<p align="center">
<img src="images/register.png" width="280" alt="Marking a register">
</p>

The box at the top right of the register says whether it is **Saved on this device** and the counts show how many are present, absent, late and excused.

**A new register starts with everyone present** (you can change this to everyone absent under **Profile → How attendance is counted**).

**Students who are not on the list.** Tap **Add student** and choose the **Reason** first: it decides how you give the student.
- **Late admission**, **Transferred from another class**, **Missing from the class list** or **Other**: type the admission number and full name.
- **In the wrong stream** (only for a class with streams): the admission number becomes a list of every student on the class's other streams (admission number, name and stream), even streams you don't teach. Pick the student; the name fills itself in.

Choose how to mark them and tap **Add and mark**. They are marked straight away and show as **Pending**.
- A pending student is on that class's registers for **every trainer** of the class, not only yours, so other units' trainers mark them too, as **Pending**.
- A new student waits for the MIS Officer. A student in the wrong stream waits for the **MIS Officer or the HOD** to tap **Move here**; until then they stay on their old stream's list too.
- On a combined lesson, **Add to stream** says which stream the student joins.

**Locked registers.**
- A register becomes **locked** a set number of hours after it was made (48 by default; see **Profile**). Changing a locked register asks you for a reason, which is recorded.
- A register from a **term that has ended** cannot be changed at all, unless the HOD or MIS Officer unlocks it (see [9.3](#93-unlocking-an-earlier-terms-registers-and-marks)).

### 3.3 Sending registers

There is no Send button: registers are sent **automatically** whenever the device is online. If a register has been waiting for two days or more, a warning appears at the top of the app. **Profile → Class lists** shows when registers were last sent.

### 3.4 Using more than one device

You can sign in on several devices, for example a phone and a laptop.

- Each device brings down the registers you made on your other devices, so the timetable shows them everywhere.
- If two devices change the same register, each student keeps the **latest** mark, wherever it was set. One device cannot wipe out another's work.
- Personal choices such as the repeating slots and the register's sort order stay on the device where you set them.

---

## 4. Lesson QR codes and ID cards

### 4.1 Show a lesson QR code (students check themselves in)

1. Open today's register and tap **Show lesson QR**.
2. A large code appears. It is made on your device, is unique to this lesson and **changes every 20 seconds**, so a photo of it is useless later.
3. Students scan it with the Student-POE app or their normal camera. Each check-in appears on your register within seconds once the student's device is online.
4. In a QR lesson, students who do not scan count as **absent** unless you mark them yourself.
5. Tap **Close** when you are done.

<p align="center">
<img src="images/lesson-qr.png" width="280" alt="The lesson QR code on the trainer's phone">
</p>


Neither you nor the students need internet during the lesson. The server checks every check-in against your record of which codes were shown and when; a forged, old or other-lesson code is refused, even if it arrives months later.

A student from another class is refused on their own device. In a combined lesson (streams or classes ticked together), students of every class in it can check in, and each check-in goes to the student's own class's register. A class joined for every unit (a slash) is one class, so all its students check in to it.

### 4.2 Scan students' QR IDs

Every student's QR ID is shown in their Student-POE app (on their profile).

1. In the register, tap **Scan ID cards**.
2. Everyone not already marked by hand starts as **Absent**. Choose **Mark scanned trainees as** Present or Late.
3. Point the camera at each student's QR ID. Each one is marked as it is read.
4. Tap **Done**.

---

## 5. Reports: the term register

Open **Reports**. It starts on the **Attendance** tab; tap another tab for another report.

### 5.1 Choose what to see

Tap the line under the tabs:

- **Term**: the current term is chosen. Earlier terms can be chosen to look back (this needs internet).
- **Class** and **Unit**: trainers see their own units; the HOD and MIS Officer see every class.
- **Stream**: a class with streams is listed once, for example *ICT L6CS-26S (streams A, B)*, with a **Stream** choice next to the unit.
  - **All streams** shows every stream's students on one register, each with their stream letter. It is offered to the HOD and MIS Officer, and to a trainer who teaches that unit in every stream. Choose a stream to see just that stream.
  - A trainer who teaches the unit in only some streams sees their own: with two or more of them, the first choice is **Streams A + C (yours)**, which shows those together. The other streams show as **locked**, with the name of the trainer who teaches them.
  - A stream that does not take the unit shows *no (unit)* and cannot be chosen.
  - Submitting to the HOD, approving and unlocking are done one stream at a time: choose the stream first.
- **Minimum %**: the attendance below which a student is flagged (75% to start).

### 5.2 What it shows

- **Two figures**: lessons recorded and average attendance.
- **List view** (phones): one row per student with a strip of the weeks marked, the latest first (green present, amber late, red absent, blue excused; a wide cell is a CAT or practical), their percentage and their Actual/Possible hours.
- **Sheet view** (on by itself on a computer; on a phone, tap the small table button beside the order): the full grid, laid out like the Excel class register. Tap a heading (Admission no, Name, Possible hrs, Actual hrs, %) to sort.
- **Weeks**: only the weeks with something marked are shown, headed with their dates (*5 - 9 Oct*), the latest week first. A week has 2 lesson columns, or up to 5 when more were taught.
- **CATs and practicals**: each one taken in **CAT Attendances** is a column in its week, headed **CAT 1** or **PRAC 3**, with each student's mark (*Ab* for absent). They do not count in the hours or the percentage.
- **Who to show**: tap a label under the coloured line, for example **Below 75%**. In the box you can also choose **Waiting for approval** and change the **Minimum %**.
- **Order**: by admission number (the default), by name, lowest first or highest first.
- **Legend** (tap **?**): the colours, and how Late and Excused are counted, for example *Late counts - 50%, Excused counts - 100%*.
- A class with no students says **No trainees in this class yet** instead of showing an empty table.

**How hours are counted.** Possible hours count only the lessons a student was on the register for, so someone who joined mid-term is not penalised. Each lesson's length is the **hours per lesson** the MIS Officer set for the term (or, if not set, the unit's hours per week ÷ lessons per week). A Late or Excused mark counts for the share shown in the legend.


<p align="center">
<img src="images/report-list.png" width="280" alt="The term register on a phone">
</p>

### 5.3 CAT registers

CAT attendance is listed in its own card, **CAT Attendances**, under the term register. It does not count in the register's hours or percentage. Tap one to open it.

In the Excel register and the printed copy it gets its own **CATs** sheet (a page of its own when printed): one column for each CAT and practical, with its date, and for each student **P**, **Ab** (absent), **L** or **E**. Totals at the foot give how many sat, how many were absent, and how many of those sat the supplementary.

A student who missed a CAT and sat it later shows, under the CAT, as **Ab (Supplementary CAT - Sat 19 Mar)**. That is when the same title was taken again on another date, or a **Supplementary CAT Attendance** was taken after the latest CAT they missed.

### 5.4 Export and print

| Button | Result |
|---|---|
| **Export Excel register** | RVNP's General Class Register template, filled in: crest and title block, lecturer, class, level, duration, subject, the weeks marked with their CATs and practicals, Possible and Actual hours, the % formula, and the lecturer's and HOD's comments. Pending students are tagged *(pending)*. A second sheet, **CATs**, has the CAT attendance ([5.3](#53-cat-registers)). |
| **Print or save PDF** | The same layout, to print or save as a PDF from the print dialog, with the CAT attendance on a page of its own. |

### 5.5 Submit to the HOD

At the end of the term, add your comment under **HOD approval** and tap **Submit to HOD** (**Submit again** after a correction). The HOD's decision (approved or returned) and their comment appear in the same place.

### 5.6 An earlier term

Choosing an earlier term shows that term's register read-only, with a notice that it is **Locked**. The HOD and MIS Officer see an **Unlock for 7 days** button there (see [9.3](#93-unlocking-an-earlier-terms-registers-and-marks)).

---

## 6. Marks (continuous assessment)

Open **Reports → Marks** and choose the class and unit. For a class with streams, the **Stream** choice works as in [5.1](#51-choose-what-to-see): **All streams** (or your own streams together) puts every student in one table with their stream letter, or choose one stream. Each student's marks are still kept with their own stream, and you can only change the marks of the streams you teach. **Export Excel marksheet** exports the streams on screen in one marksheet.

| Column | Meaning |
|---|---|
| **S/N** | Serial number in the order shown. |
| **Student** | Name, admission number and CDACC registration code (when uploaded). |
| **CAT 1–3** | Oral / theory marks, each a percentage (0–100). |
| **PRAC 1–3** | Practical marks, each a percentage (0–100). |
| **AVG** | The three added together and divided by 3. A CAT not done counts as 0. |

Only the columns for the unit show, set by the HOD or the MIS Officer (section 9.6): a theory unit has CAT 1–3 only, and a practical and oral unit has **ORAL 1–3** in place of CAT 1–3. A unit not set yet shows all six. If a theory unit already has practical marks, they still show, with a note.

- Type a mark: it is **saved on this device as you type** and sent when there is internet. **Enter** moves down the column.
- A mark over 100 is shown in red and not saved.
- **Search** by name or admission number; **sort** by S/N, name or either average; 30 students to a page.
- **Export Excel marksheet** gives RVNP's *Continuous Assessment Marks Sheet per Unit of Competency*.
- **Send now** sends straight away instead of waiting.

<p align="center">
<img src="images/marks.png" width="280" alt="Entering marks">
</p>

**One marksheet for the unit's whole life.** A unit that runs over several terms, even with different trainers, keeps CAT 1–3 and PRAC 1–3 on one sheet. Each mark remembers the term it was entered in.

**Locked marks.** Marks entered in a term that has ended show with a dashed border and cannot be changed. A notice above the table says which term they belong to; the HOD or MIS Officer can unlock them for 7 days from there.

Only the trainer of the unit (or the HOD) can change marks; others see them read-only.

---

## 7. POE evidence: reviewing students' work

Students send scanned CATs and practicals from their app. New documents are saved in **the student's own college Google Drive** and shared (view only) with the unit's trainer, the HOD, the MIS Officer and the college's backup account. Documents sent before version 4.16 stay in the college Drive. POE needs internet.

**Connect Google first (once).** To open documents in students' Drives, connect your college Google account in **Profile → Google account**. Students' documents are shared with that address. When your Google sign-in has run out (after about an hour), the preview shows **Sign in to Google**: tap it and carry on.

### 7.1 Trainers: review evidence

1. Open the **POE** tab. The dot shows how many submissions are waiting for you.
2. **By unit** is a table with one row per submission: **Student**, **Admission no.**, **Unit**, **Item** (for example *CAT1*, with its version), **Mark** (the mark for that item in the unit's marksheet, *–* if none), **Sent**, **Status**, and a **Review** (or **Preview**) button.
   - Tap the line to choose the status (**To review**, **Approved**, **Returned**, **All**), the **class** and the **unit**. Below it is the **name or admission number** search.
   - Tap a heading to sort by it (tap again to reverse). Long lists come in pages, with **‹ Previous**, **Next ›** and rows per page under the table.
   - **Export Excel** and **Save as PDF** under the table give the filtered list.
3. Tap **Review** to open a submission. The preview shows the student's name and the item, their admission number, the unit and the version, and every page.
4. Choose **Approve**, or write a note and choose **Return to student** (a note is needed when returning).
5. After each decision the next waiting submission opens, in the table's order. **‹ Previous** and **Next ›** move through the table; **Open in Drive** opens the original file.

**Changed after sending.** The app remembers each document's fingerprint when it is sent. If the student changes the file in their Drive afterwards, the preview shows **This file was changed in the student's Drive after it was sent**, and the list marks it *changed after sending*. Check it carefully before deciding.

**"Not shared with you yet."** A document is shared with a unit's new trainer the next time the student's phone is online. If it says so, ask the student to open their app, and check that **Profile → Google account** shows your college address.

<p align="center">
<img src="images/poe-list.png" width="280" alt="Evidence waiting for review">
<img src="images/poe-preview.png" width="280" alt="Previewing a submission">
</p>

Previews open faster the second time: files you have opened are kept on the device, and the next submission is fetched while you read the current one.

You also see evidence for units you taught in earlier terms, read-only. Only the unit's current trainer (or, if it is not taught this term, the trainer who had it last) and the HOD can approve or return.

### 7.2 Verification (internal and external)

Open **POE → Verification**. A panel checks a sample of the evidence each trainer approved, class by class and unit by unit.

**1. Set up verification** (MIS Officer or Internal Assessment Officer). Tick the **trainers who verify** and the **classes to verify**, choose the members per panel, then tap **Make the panels and allocate**. The app makes the panels, gives every class to a panel and every unit to a member who does not teach it, and draws the samples.

**2. Check the panels.** Tap a panel under **Verification panels** to open its page: its chair, its members and its classes. **Change panel** changes the chair or the members. **Delete panel** is at the bottom.

**3. Give a panel another class.** On the panel's page tap **Give a class**, choose the **class and unit** and the **verifier**, then **Give it and draw the sample**. A trainer is never given their own unit. The app draws the sample at once:

| Students with approved evidence (N) | Students checked |
|---|---|
| 10 or fewer | all of them |
| more than 10 | the larger of 10 and √N × risk, rounded up |

The **risk** is 1, or **1.5** when the trainer is new to the unit or nothing in the class-unit was returned, or **2** when the trainer's last verification was *Not verified*. For example, 40 students give 10 (or 10 at 1.5), and 120 give 11 (17 at 1.5).

Students who were **returned and then approved**, files **changed after sending**, and one student from the **top, middle and bottom third of the marks** are put in first; the rest are drawn at random from a saved number, so nobody can choose them. Only the HOD can **Draw again** (the reason is kept in the history).

**4. The verifier checks each student** (POE → Verification → *Class-units given to you*, then tap the class-unit). Tap a student in the sample to open the row: their approved files are there, with the check. Tick **Valid**, **Authentic**, **Current** and **Sufficient**, choose **Agree** or **Do not agree** with the trainer's decision (a comment is needed to disagree), and **Save**. To agree for several at once, tick them and tap **Agree - all four met**.

**5. Give the result**: **Verified**, **Verified with actions** or **Not verified**, with the actions for the trainer (needed unless verified), then **Submit the result**. If you disagreed with the trainer on **2 or more** students, or on more than **20%** of the sample, the sample is first **doubled**, and then, if that happens again, **every student** is taken in; check the new students and submit again.

**6. The trainer responds** under *Verification of your units*, and the **panel chair or the HOD** taps **Sign the report**. **Print the report** gives it with the verifier's, chair's and HOD's signature lines; **Export Excel** gives the checks as a table.

**External verification.** The MIS Officer or Internal Assessment Officer chooses an **External Assessment Officer** for a class-unit on the panel's page. Once the panel has submitted its result, the officer signs in, sees that class-unit's sample (and the panel's checks), records their own checks, can **Ask for 5 more students**, and saves their **external result**.

### 7.3 By student (HOD, MIS Officer and Internal Assessment Officer)

Tap **By student** to see one class at a time as a table:

- The class line reads, for example, *ICT DICT-25S-RS2 (20 students, 5 units)*.
- Each row shows how many items the student has **sent**, **approved**, **with trainer** and **returned**. Search, filter and change the order as in 2.3.
- Tap a student to open their units and items: **✓** approved, **•** with the trainer, **↺** returned, **–** not sent, with the item's **mark** from the unit's marksheet under each. Tap a symbol to open that file.
- **Review** (or **Preview**) on a row opens that student's first submission waiting for review, then **Next ›** goes through their other files unit by unit, to approve or return each one.
- Tap a heading to sort by it; long classes come in pages.
- **Export Excel** and **Save as PDF** under the table give the whole filtered list.

<p align="center">
<img src="images/poe-by-student.png" width="280" alt="Evidence by student, with one student opened">
</p>

---

## 8. Absences (HOD and MIS Officer)

The **Absences** tab lists students who have missed more lessons of a unit than the limit you set.

1. Tap **Missed more than … lessons of a unit** to change the number, then **Save**. The limit is shared by the HOD and MIS Officer (3 to start).
2. The tab's red dot shows how many students are over the limit.
3. The table shows each student and unit: class, unit, trainer, **Missed** (for example *5 of 18*) and **Attendance %**. A double lesson counts as two. Rows below 75% attendance are highlighted.
4. Filter by **class**, **search** by name, admission number, unit or trainer, and **sort** by any column.
5. Choose an earlier **term** to look back.
6. **Export Excel** or **Save as PDF** to share or print the list.

<p align="center">
<img src="images/absences.png" width="280" alt="The Absences list">
</p>


---

## 9. HOD tasks

<p align="center">
<img src="images/manage.png" width="280" alt="The Manage tab">
</p>

**Manage has five parts**: **Home**, **Approvals**, **Classes**, **People** and **Setup** (the Internal Assessment Officer has the first three).

- **Home** lists only what needs you, such as registers to approve, class units behind on marking or a backup problem, and the latest changes under it. Tap a line to go there.
- **Every list works the same way.** On a computer it is a table: tap a heading to sort by it. On a phone it is one row for each. Tap a row to open that student, class, staff member or class unit; **Back** returns to the same place in the list.
- **Each page has a History tab**: what was changed, by whom and when.
- **"Updated 2 min ago"** at the top says how fresh the list is; tap it to read it again. Without internet the last copy shows, marked **Saved copy**.
- **When you change something**, the top of the page says **Saving**, then **Saved**. If it could not be saved, it says why, with **Try again**. Most changes offer **Undo** for a few seconds. Withdrawing or moving a student, class reps, and switching staff on or off can be done without internet: they wait on the device and are sent later. Approvals need internet.

### 9.1 Approvals

**Manage → Approvals** lists everything waiting for you: term registers, marksheets and new students.

- The labels under the coloured line show how many there are of each; tap one to see only those. Tap the search box to filter by class, unit or who sent it, or to see what is **With someone else**, **Approved** or **Returned or rejected**.
- Tap one to read it, add a comment, then **Approve** or **Return** (returning needs a comment). Approving a register or marksheet asks for your PIN.
- **To approve several at once**, tick them and tap **Approve** at the bottom. If one cannot be approved, it says which and why, and it stays ticked.

### 9.2 Class units: attendance, candidates and files

**Manage → Classes → Class units** is one list of class units, with those behind on marking first (HOD). The coloured line shows how many are **Behind** and **Up to date**; tap a label to see only those. Search by class, unit or trainer; tap the search box to filter by class or trainer, or to look back at an earlier term. **Save this view** keeps a search and its filters as a button above the list, on this device. The MIS Officer has the same list without the marking figures.

**Tap a class unit** to see lessons marked against lessons due, the last lesson, the attendance rate, whether the term register is approved, and each student's attendance. From there:

- **Open the report** goes to its register in Reports.
- The **Who can sit** tab answers who can sit the unit's summative assessment, with the reason for each student who cannot. The rules are in one line at the top; **Change** sets the least attendance and the POE and marks needed, and they are remembered on this device. **Excel** and **PDF** download the list.
- **Make files** makes its register and marksheet.

**To make many files at once**, tick the class units (the box beside the count ticks all that are shown) and tap **Make files** at the bottom. Choose registers, marksheets, Excel, PDF, whether to save them in Google Drive too, and one folder for each class, unit or trainer. You get one zip file. Files are made for this term, so an earlier term's list has no tick boxes.

The **Internal Assessment Officer** sees the class units to choose from; tapping one shows who can sit.

### 9.3 Unlocking an earlier term's registers and marks

When a new term starts, every register and mark from the previous term is **locked**. To let a trainer correct one:

- **Registers**: open **Reports**, choose the earlier **Term**, the class and unit, and tap **Unlock for 7 days**. Tap **Lock again** when the correction is done.
- **Marks**: open **Reports → Marks** for the class and unit and tap **Unlock … for 7 days** in the notice above the table.

The unlock lasts 7 days, then the register locks again by itself. Registers that a device had not sent before the term ended are still accepted: only changes are locked.

### 9.4 Students and their phones (HOD and MIS Officer)

**Manage → People → Students** lists every student, with those who have **No phone** counted under the coloured line. Tap a student to open their page: attendance, marks and POE in each unit, then their phone, POE helper, class, registration code and college email. The MIS Officer can also move them to another class, withdraw or restore them, and make them a class rep.

The MIS Officer's search box finds a student, a staff member or a class from any of the lists in People: matches from the other lists show above the list.

A student checks in and sends evidence only from the phone they set up, and only in the browser they set it up in. Another browser on the same phone counts as another phone. If a student:

- gets a new phone, or loses theirs,
- resets their phone or clears the browser's data, or
- needs to use a different browser,

they see *"already registered on another phone or browser"*. To free them:

1. Open **Manage → People → Students** and find the student by name, admission number or class.
2. Tap the student, then **Reset phone**, and confirm.

To reset several at once, tap the label **Phone set up**, tick the students and use the bar at the bottom.

**POE helper.** A student with no phone can have a classmate scan and send their POE: open the student and tap **Set a helper**, or use **Add** (**Add a helper** for the HOD). To see everyone who has one, tap the search box and choose **Has a helper**.

The next phone or browser the student sets up becomes theirs. Their old phone stops checking in. Their check-ins, evidence and attendance stay. Each reset is recorded with who did it and when.

<p align="center">
<img src="images/manage-phones.png" width="280" alt="Student phones, with the Reset phone button">
</p>

### 9.5 Backup of approved evidence (HOD and MIS Officer)

Students keep their documents in their own Drive, and a student's college account is removed when they leave. So approved documents are copied into the **backup account's** Drive (for example ictpoe@rvnp.ac.ke), in a folder called **The ARK - Archive**, sorted by class and student. Only the approved version is copied.

**Manage → Setup** has one line for each part of the system, with a coloured dot and what needs a look: **Backup**, **Unit types**, **Saved registers** and **History**, and for the MIS Officer also **Google Drive**, **Errors**, **Server figures**, **Term** and **Trainer loading**. Tap a line to open its page.

**Manage → Setup → Backup** shows:

- **How full the backup account's Drive is**, as a bar (for example *41 GB of 50 GB used*): the account's own use against the space typed in Manage → Setup → Google Drive.
- **The last backup**: how many documents were copied, how many had been changed by the student after sending, and how many could not be copied. **Try again** retries the ones that failed (usually because the student deleted the file or stopped sharing it).
- How many approved documents are **waiting** for the next backup, and when the **trainers' files** were last copied.

To back up:

- Tap **Back up now** (or **Back up trainers' files**). It starts within a few minutes; a large backup carries on over several runs.
- Or choose **Repeat** (every day, week or month) and the hour, and tap **Save**.

**When the Drive fills up.** From **80% full**, a warning appears here and a dot on the Manage tab, for the HOD and the MIS Officer. At **95%** backups stop, so the Drive never fills up halfway through. Then either:

- ask IT to give the backup account **more Google Drive space**, or
- **switch to another college account**: set up the Drive bridge under that account (Technical Documentation, 4.3) and change the **Backup account** in Manage → Setup → Google Drive. Copies already made stay in the old account.

<p align="center">
<img src="images/manage-backup.png" width="280" alt="Backup: storage gauge, last backup and schedule">
</p>

---

### 9.6 Unit types: how each is assessed (HOD and MIS Officer)

**Manage → Setup → Unit types** lists every unit in the trainer loading. **Not set** shows those still to do.

- **Several at once**: tick the units, tap **Set type** and choose one type for all of them, or **What is suggested for each**. What is suggested comes from the marks so far and the CDACC nominal roll. Read it first: **Theory only** is suggested when there are no practical marks yet.
- **One unit**: tap it to open its page, then **Change** to choose **Theory and practical**, **Practical and oral** or **Theory only**. If one course is assessed another way, such as MIS in a Diploma, tap that course. Its **CDACC code** goes there too; common units are not on the nominal roll, so type theirs. **Use what is suggested** fills in the suggestions.

The type decides the columns in Marks and on the marksheet, the CAT Attendances titles, the POE items, the papers in Tools, and what counts as missing. Marks are never deleted, and uploading the loading again keeps what you set.

### 9.7 History (HOD and MIS Officer)

**Manage → Setup → History** lists every change with who made it and when. Search by name, class or change, or tap the search box to see only approvals, students, staff, classes and term, or backup and settings. It cannot be edited.

---

## 10. MIS Officer tasks

Sign in with your name and PIN. Everything below is under **Manage**. The first time on a new system, tap **Use staff code** and sign in with `MIS` and the set-up PIN, then choose your own PIN (see the Technical Documentation).

### 10.1 Start of each term

**Term** (Manage → Setup → Term)

The page shows the current term, what is printed on registers, and its weeks with this week marked. The app makes the **12 teaching weeks** and skips the breaks.

*To change the current term*, tap **Change term**: its name, first teaching day, what is printed on registers (*SEP-DEC 2026*), the assessment series printed on marksheets (*Nov/Dec 2026*), the hours for each lesson (*1.5*) and any **break weeks** (any day in each break week). Then **Save**.

*To start a new term*, tap **Start a new term** at the bottom:
1. Type its **name** (for example *Term 1 2027*), the **first teaching day**, what is printed on registers and the assessment series. Tap **Next**.
2. Read what will happen: the current term ends, and its students become inactive until their new class lists are uploaded. Marks, registers and evidence are kept.
3. Type the new term's name to confirm, then tap **Start the term**. A name that is already used is refused.

<p align="center">
<img src="images/manage-term.png" width="280" alt="The current term in Manage">
</p>

> **Starting a new term closes the old one.** All registers and marks of the old term are locked from that moment (see [9.3](#93-unlocking-an-earlier-terms-registers-and-marks)).

**Trainer loading** (Manage → Setup → Trainer loading)
1. Choose the department loading workbook (`.xlsm` or `.xlsx`). The app reads the **Subject Loading**, **List of Trainers** and **List of Subject** tabs.
2. If the workbook also has classes from other departments (for example *BCE* or *HT* classes where an ICT trainer teaches a shared unit), the preview lists each department with a tick box. They are **left out** unless you tick them; the totals and the table change as you tick. Your own department's classes always load.
3. Check **What will change**. It lists the class units with a different trainer, the new ones, those with other lessons or names, and those not in the file. What is ticked is saved. **Nothing is removed unless you tick it**, and a unit added or given to a trainer in the app keeps what was set in the app unless you tick the file's. Then tap **Save**. If somebody changes the loading meanwhile, the list is read again before anything is saved. Every trainer gets an account; anyone listed as HOD gets the HOD role.

**Two ways of joining classes in the loading** (the preview says how many of each it found):
- **A slash** (*ICT L5LIS-26S/L6LIM-26S*): the two classes learn **every unit together**. The app treats it as **one class**: one register, one report and one marksheet per unit. Upload **both** MIS class lists (here *LISL5-…* and *LISL6-…*) into it; the app suggests it for either list, and the second list does not mark the first list's students as missing.
- **A comma** (*ICT L6ICT-26J, ICT L6ICT-26M-CT*): the classes learn **that unit together**, and other units apart. Each class gets the unit, with its own register, report and marksheet; the trainer marks them together as one lesson (see [3.1](#31-choose-the-lesson)). No class called "A, B" is made, and ones left by earlier loadings are removed when nothing uses them.

**Class lists** (Manage → Classes)
1. Tap **Add**, then **Class lists**, and pick one or more class register PDFs from the MIS system (the same register as Excel or CSV also works).
2. For each file the app reads the class code (for example *CSCL6-25-S-RS*) and every student, and ticks the streams in the loading the class belongs to (*ICT L6CS-25SA / SB / SC*).
3. Tap **Check changes** to see who is new, who is already on the list, who is moving, names spelt differently, and anyone missing from the file. Tap a line to read the names. Nothing is saved yet.
4. For a class with streams, every student is listed with the stream they will go to. The first time, the list is divided into equal parts in list order (for example 82 students in 3 streams: 28, 27, 27). Tap **A / B / C** next to a student to move them, or **Split the list evenly again**.
5. Tap **Save class list**.

Uploading a newer list later keeps everyone in their stream; only new students are shared out. **Nobody is removed** unless you tick them as having left. The list shows every class with its streams and number of students; tap a class to see its students, units and history, to upload its list again, and to move, withdraw or restore several students at once.

**CDACC registration codes**: tap **Add**, then **Registration codes**, and choose any Excel or CSV with admission numbers and registration codes (a filled marksheet works). You see which codes are new, different or not on any class list, then tap **Save the codes**.

### 10.1a A new class, its units and trainers (HOD and MIS Officer)

**Manage → Classes** lists every class, those that need a trainer first.

**To add a class**, tap **Add**, then **Class**:
1. Type the class code, for example *ICT L6CS-27J*.
2. If another class takes the same course, **Copy units** brings its units, with the trainers too if you tick it. Or tap **Add units** and tick them; **New unit** adds one that is not in the list.
3. Tap **Choose a trainer** beside each unit. Those who teach the unit are first, then those with the fewest lessons; each shows their lessons a week out of the usual most, 24. You can go over it after a warning. A unit can be left without a trainer.
4. Add students one at a time, by pasting a list, or from a file. A student already in another class is marked: **Move here** or leave them there.
5. Tap **Save class**. Everything is saved together, or nothing is. A class you have not finished stays on your device; **Carry on** opens it again.

**To change a class**, tap it. **Add units** and **Add students** are on its page. Tap a unit to change its trainer or lessons a week, to have it taught together with another class, to see who has taught it, or to remove it from the class.

- **When the trainer changes**, the registers and marks already saved stay under the earlier trainer's name. They can still open the register in Reports, but not mark it.
- **When two people change the same unit**, the second sees *… changed this first* with both choices, and picks **Keep theirs** or **Use mine**.
- **Someone not listed** adds a trainer who has no account yet. They sign in with the first-time PIN.
- A removed unit's registers and marks are kept, and can still be opened in Reports.

### 10.2 Students added by trainers

These are in **Manage → Approvals**, under the label **New students**. Tap one:
- **Approve** adds them to the class (**Move here** if they are on another class's list, for example a student a trainer found in the wrong stream; the HOD can also move or reject those);
- **Same as…** is for a typo or duplicate: their marks count for the student you pick;
- **Reject** leaves them out of that class's registers and reports.

A newer class list that includes a pending student confirms them automatically.

### 10.3 Staff and roles

**Manage → People → Staff** lists everyone with their staff code and roles, and says who has no PIN yet, has ended or is switched off. Tap a person to change their roles, end date, PIN or account, or to see what was changed on it.

| Task | How |
|---|---|
| **First-time PIN** | Tap **Add**, then **First-time PIN**, enter 4 to 8 digits and tap **Set the PIN** (or **Change**). Anyone without a PIN of their own signs in with it and must then choose their own. Give it to staff privately; **Remove** stops it working. |
| **Reset a PIN** | Tap the person, then **Reset PIN**. With a first-time PIN set, you can send them back to it (they choose a new PIN at their next sign-in), or issue a one-off PIN instead. A one-off PIN is shown **once**: give it to them privately. Only the MIS Officer can reset PINs. |
| **Roles** | Tap the person, then tick **Trainer**, **HOD**, **MIS Officer**, **Internal Assessment Officer** or **External Assessment Officer**. You cannot remove your own MIS role. External officers, guests and trainers have **Account ends**: after that date the account stops working (it shows *Ended*). A guest must have one. |
| **Switch an account off** | Tap the person. **Switch off** signs them out on every device. **Switch on** restores the account. |
| **Add a staff member** | **Add**, then **Staff member**: staff code, name and role (Trainer, Internal Assessment Officer, or External Assessment Officer with the date the account ends), then **Add and issue PIN**. |


<p align="center">
<img src="images/manage-staff.png" width="280" alt="Staff, roles and the first-time PIN">
</p>

### 10.4 Archive or delete a class

When a class has finished:

1. Tap the class under **Classes**, then **Archive this class** at the bottom of its page. It disappears from day-to-day screens with its students and loading. Nothing is deleted.
2. **Archived classes** is at the bottom of the class list. Tap a class there, then **Bring back** to undo the archive.
3. **Delete class** removes an archived class from the database for good: its students, loading in every term, registers, check-ins, marks, sign-offs and evidence records. You type the class name to confirm, and a file with everything being deleted is saved to your device first.

**The Google Drive copies are never touched**: attendance sheets, marksheets and students' evidence files stay in Drive.

### 10.5 Google Drive

**Manage → Setup → Google Drive** shows whether the Drive link is **Connected** and when it last updated.

Each trainer's Drive folder gets **Attendance register - <term>** and **Marksheets - <term>**, rewritten from the database within a few minutes of a change (edits made in the sheets are replaced). Evidence is stored as **POE / Class / Adm No - Name / Unit - CAT1 - v1.pdf**, listed in the sheet **POE - Evidence index**.

A folder is made automatically for every trainer in the loading who does not have one. You can also choose a trainer's folder or paste its link on this card.

Setting up the Drive link is a one-off job described in the Technical Documentation.

**Backup account.** Students' new documents are in their own Drives. Every one of them is also shared with the **Backup account** set on this card (for example ictpoe@rvnp.ac.ke), so the department can always see them; approved documents are copied into it by the backup (see [9.5](#95-backup-of-approved-evidence-hod-and-mis-officer)). It must be the account the Drive bridge runs as. Type the address and the **Space (GB)** the college gave that account (for example 50), then tap **Save**. The space is typed in because, with the college's shared (pooled) Google storage, Google reports only the whole college's total, not one account's allowance.

---

## 11. Your Profile

| Section | What you can do |
|---|---|
| **Name and roles** | Shows who is signed in. **Change PIN** and **Sign out** (signing out keeps everything on the device). |
| **How attendance is counted** | How much of a lesson a **Late** arrival and an **Excused** absence count for (50% and 100% to start); how many hours until a register **locks**; whether new registers start with **everyone present** or **everyone absent**. Tap **Save**. The Late and Excused shares apply to your units' reports and Excel registers, including the copies the HOD sees. |
| **Google account** | **Connect Google** with your college account, so students' POE documents are shared with you and you can open them. **Use another account** changes it. |
| **Class lists** | When registers were last sent, and when class lists were last downloaded. **Download class lists** fetches the latest now. **Student app link** shows a QR code and link for students to set up their app. |
| **Backup and transfer** | **Export backup** saves everything on the device to a file (useful before a long time offline or before changing phones). **Import backup** loads such a file on another device. **Erase this device** removes all data from this device (it warns you if any registers have not been sent). |

<p align="center">
<img src="images/profile.png" width="280" alt="Your Profile">
</p>

---

## 12. Students: the Student-POE app

### 12.1 Set up your device (once, with internet)

1. Open the student app address, or scan the **Student app link** QR code your trainer shows. Add it to your home screen (see [1.1](#11-install-the-app-on-your-phone)).
2. Choose your **class** (as on the MIS class list, for example *CSCL6-25-S-RS*), then your **name**.
3. Tap **Register this device** and confirm.

Your device is now **registered to you**: it checks in only you, and you check in only from this device. A registered device cannot be switched to another student. Another browser on the same phone counts as another device. If you change phones, clear the browser's data or need another browser, ask the HOD or MIS Officer to reset your phone.

The header shows **Student-POE**, your name and class (for example *Adaki Bwire Ryan - ICT L6CS-24M*), whether you are online, and **Send** with the number of check-ins waiting.

The four screens are along the bottom of the phone (at the top on a computer): **Check-in**, **Evidence**, **Submissions** and **Messages**. Tap **?** on a screen for help with it. **Check-in** has the **Scan lesson QR** button, and under it your name, admission number, the college crest and your **Student QR ID**: your trainer can scan it to mark your attendance.

<p align="center">
<img src="images/student-setup.png" width="280" alt="Setting up a student device">
<img src="images/student-checkin.png" width="280" alt="The Check-in tab with the student's QR ID">
</p>


### 12.2 Check in to a lesson

1. On the **Check-in** tab, tap **Scan lesson QR** and point the camera at your trainer's **Lesson QR**. You can also use your normal camera app.
2. You see **Attendance recorded**. No internet is needed: the check-in is saved on your device and sent automatically when you are online (or tap **Send**).

If a check-in is refused, the app says why:

| Message | Meaning |
|---|---|
| Not your class | The code is for another class. |
| Code not valid | The code was expired or not from your trainer. |
| This device is registered to another student | Only the registered student can check in on this device. |
| You are registered on another phone or browser | Ask the HOD or MIS Officer to reset your phone (Manage → People → Students). |
| You are not on the class list any more | See your trainer. |

### 12.3 Send POE evidence

On the **Evidence** tab:

**Connect Google Drive (once).** Your documents are saved in your own college Google Drive, in a folder called **The ARK - POE**, and shared (view only) with your trainer. Tap **Connect Google Drive** and sign in with your **college Google account** (@rvnp.ac.ke), then allow what Google asks. The app can only see the files it saves there. A personal Gmail account is not accepted.

1. Choose the **Unit**. Units from earlier terms are marked *(earlier term)*.
2. Tap one or more **items** (CAT1–CAT4, PRAC1–PRAC3). An item already sent shows ✓ approved, • with your trainer, or ↺ returned.
3. For each item, add the pages. **Every submission needs at least 2 pages.**
   - **Take photo of a page** opens the camera **inside the app** (allow the camera the first time). Hold the page flat inside the dashed frame, in good light, and tap the round button.
   - The app finds the page edges; drag the corners if needed, or use **Rotate** or **Whole photo**. **Retake** goes back to the camera.
   - **Keep and take the next page** saves the page and goes straight back to the camera for the next one. **Keep page** saves it and stops; **Done** closes the camera.
   - **From gallery or PDF**: choose photos, or a PDF of at least 2 pages.
   - Move pages with **↑ ↓** or delete one with **✕**.

<p align="center">
<img src="images/student-camera.png" width="240" alt="The camera inside the app">
<img src="images/student-crop.png" width="240" alt="Adjusting the page corners">
<img src="images/student-evidence.png" width="240" alt="Two pages ready to send">
</p>
4. Tap **Save and send**. The PDF is saved on your device first, then saved in your Google Drive and shared with your trainer when you have internet.
   - Google asks you to sign in again after about an hour. If a document says **Sign in to Google to send it**, tap **Sign in to Google and send**.
   - Do not change or delete your POE files in Drive: your trainer is told if a file changed after it was sent.

**High quality.** Each page is saved like a scanned document: the paper is made white and shadows are taken out, writing keeps its colour (your trainer's red marking stays red), faint pencil is darkened and strokes are sharpened. A page is usually 400–600 KB, so a 10-page CAT is about 5 MB. Take pages in good light, hold the phone steady and keep the page flat inside the frame.

Files can be up to 20 MB. If the camera inside the app cannot start on a device, the app says so and the next tap on **Take photo of a page** uses the phone's own camera app instead.

**Get told when your evidence is decided.** Under the Save button, turn on **Notify me about my evidence**. Your device then tells you when your trainer approves your work or sends it back, with their comment; tapping the message opens the app on Submissions.
- **Android**: works straight away.
- **iPhone**: first add the app to the Home Screen from Safari and open it from there (iOS 16.4 or later).
- If the switch is not shown, the college has not switched notifications on yet.

### 12.4 Submissions

The **Submissions** tab has three lists. Tap a tab to change from one to another; a list shows there once it has something in it. **My evidence** and **My attendance** are tables: search and filter in the box, tap a label under the coloured line (such as **Returned** or **Absent**) to see only those, and tap the order above the list to change it. Long tables show 30 rows at a time. In **My check-ins** you can change the order.

| List | What it shows |
|---|---|
| **My evidence** | Each piece of evidence with its unit, item, version and status: *Saved on device — sends when online*, *With your trainer*, *Approved* or *Returned*. A returned item shows **Comment:** with your trainer's note, and **Scan again** to send a new version (v2, v3…). **Save a copy** saves the PDF to your device. |
| **My check-ins** | Your QR check-ins and whether each is *Confirmed*, *Sent — waiting for trainer to sync*, *Saved on device* or not accepted. |
| **My attendance** | Every lesson your trainers marked, with your mark, and a summary of lessons present, late, absent and excused with your percentage. It is updated whenever you are online, and kept on your device as your own copy. |

<p align="center">
<img src="images/student-submissions.png" width="280" alt="Submissions: evidence, check-ins and attendance">
</p>

---

## 13. Working offline and keeping data safe

- **Everything is saved on the device first**: registers, marks, check-ins and scanned evidence. There is no time limit: data waits until the device is online, and signing out keeps it.
- **Automatic sending** happens whenever the device is online. Nothing needs to be tapped.
- **Warnings**: trainers see a warning when registers have waited 2 days or more; students when check-ins have waited 3 days or more.
- **Install the app** (add it to the home screen): the browser then keeps its data permanently.
- **Backups**: trainers can **Export backup** under Profile at any time.

**What can still lose unsent data**: clearing the browser's data or uninstalling the browser; on an iPhone, not opening the app for 7 days unless it was added to the Home Screen; and losing the device before it has synced.

**Needs internet**: signing in for the first time, setting up a student device, POE (uploading and previewing), Manage, Absences, and looking at earlier terms.

---

## 14. Troubleshooting and questions

| Problem | What to do |
|---|---|
| **"No classes for you yet"** | Connect to the internet and tap **Profile → Download class lists**. If it stays empty, the MIS Officer needs to upload the loading. |
| **A class has no students** | The MIS Officer needs to upload that class's register with the right stream ticked. |
| **"Your sign-in has ended"** | Your PIN was changed or your account was switched off. Sign in again; nothing is lost. |
| **"No PIN has been set for this staff code yet"** | Ask the MIS Officer for a PIN, or for the first-time PIN. |
| **Locked out after wrong PINs** | Wait 15 minutes, or ask the MIS Officer to reset your PIN. |
| **A register will not change** | It is locked: give a reason when asked, or, for an earlier term, ask the HOD or MIS Officer to unlock it. |
| **"That day has not come yet"** | Future days cannot be marked. |
| **A slot cannot be chosen** | It is a future day, lunch for a lesson, or outside the teaching weeks; or the unit already has 5 lessons that week. |
| **The app looks old after an update** | Close the app completely and open it again while online. It updates itself. |
| **A student's check-in says "waiting for trainer to sync"** | It is confirmed once the trainer's device has sent the lesson. |
| **A student changed phones, or wants another browser** | The HOD or MIS Officer taps **Reset phone** for them in **Manage → People → Students** ([9.4](#94-students-and-their-phones-hod-and-mis-officer)). |
| **"Unable to complete previous operation due to low memory"** | Chrome closed while the phone's camera app was open. Update the app (it now uses its own camera, which avoids this) and take the pages with **Take photo of a page**. |
| **POE says it needs internet** | Evidence lives in Google Drive; connect and try again. |

---

## 15. Asking for a change to a screen

Add **`?notes=1`** to either app's address, for example https://ark26.pages.dev/?notes=1.

1. A strip appears at the top. While **Pick** is on, tap anything on the screen and type what you want changed (or tap one of the ready phrases such as *Bigger* or *Move it up*), then **Save**.
2. Turn **Pick** off to move around the app normally, then back on to carry on.
3. **Copy** gives one block of text listing every note, ready to send to whoever maintains the app.

Anything typed into the app's own boxes is never included, but words printed on the screen are (for example a student's name on a register row), so trim those out before sending. **Close** puts the page back to normal; **Clear** forgets your notes.
