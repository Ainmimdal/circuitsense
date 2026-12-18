# Elera beginner user study

Everything needed to run the user acceptance test (UAT) of Elera with people who have never built a circuit: the plan, the session script, the tasks, the consent form, the questionnaires and how to score them. Print sections 5 to 8 once per participant.

The test has five tasks. Each of the six project objectives in Chapter 1 of the report is covered by at least one task, so the UAT checks the main features of the system and not only the lessons. Task 3 is the main task. It tests Auto Wire and Auto Layout separately, each in the situation it is meant for, and checks whether the participant can tell which one to use.

A ready-to-print pack (the forms below laid out one per page) and the prepared Task 2 circuit and Task 5 picture are in the `UAT pack` folder next to the report drafts.

Check your department's requirements before recruiting. Some faculties need supervisor sign-off or an ethics form for any study with human participants, and participants under 18 need a parent's or guardian's consent.

## 1. What the study answers

| # | Question | Measured by |
|---|---|---|
| Q1 | Can a complete beginner use each main feature of Elera without help? | Task completion and help level, one task per objective (Table 1) |
| Q2 | How long does it take, and where do they get stuck? | Time on task, observer notes |
| Q3 | Do they find it usable? | System Usability Scale (SUS) |
| Q4 | Do they come away more confident? | Confidence before and after (1 to 5) |

**Table 1. Tasks and the objectives they cover**

Auto Wire and Auto Layout do different jobs. **Auto Wire** connects the parts that are already placed and never moves them. Use it when the parts are where you want them. **Auto Layout** moves the parts into a tidy arrangement, connects them and routes the wires. Use it when the parts are scattered or the circuit looks messy.

| Task | Objective covered | What the participant does | Limit |
|---|---|---|---|
| T1 | 1. Circuit builder (with the guided lessons) | Builds the Blink lesson by placing and wiring parts, then runs it | 6 min |
| T2 | 2. Real-time validation | Reads a validation message and fixes the wiring mistake it describes | 3 min |
| T3a | 3. Auto Wire and 4. Component library | Finds parts in the library, puts them on the breadboard where they like, then connects them without moving them (Auto Wire) | 3 min |
| T3b | 3. Auto Layout and 4. Component library | Adds two more parts anywhere, then lets Elera tidy the whole circuit and connect it (Auto Layout), and judges whether the wiring is clear | 3 min |
| T4 | 5. AI assistant | Asks the assistant to add an LED on pin 9 and accepts the change | 3 min |
| T5 | 6. Component builder | Makes a custom part from a picture and adds it to the circuit | 4 min |

Targets for the report (confirm with your supervisor): at least 80% of participants complete each task without help, a mean SUS of 68 or more (68 is the commonly cited average across systems), and a rise in mean confidence.

## 2. Participants

- **How many:** 5 to 8. Five already show most usability problems. Confirm the number with your supervisor.
- **Who:** adults with no electronics experience: never used an Arduino or a breadboard, never used Tinkercad Circuits, Wokwi, Fritzing or Cirkit Designer. Programming experience is fine but record it.
- **Screening question:** "Have you ever connected parts on a breadboard or programmed an Arduino?" If yes, thank them and do not include them.
- Do not use friends who have watched you build Elera.

## 3. Setup

- A laptop with a mouse (trackpads make dragging harder and would measure the trackpad, not Elera), Chrome or Edge, screen at 1366x768 or larger.
- Elera open on the deployed site in a fresh private window for each participant, so no earlier project or tutorial state carries over.
- **AI assistant (for T4).** T4 uses the free AI model built into Elera, which is selected by default, so nobody needs an API key. Before each participant, open the AI assistant, send "hello" to check that it answers, then clear the chat. Leave the action mode on "Ask before applying".
- **Task 2 circuit.** Already made: the Blink circuit with the wire from the LED's short leg (C) to the ground rail removed. Elera shows the warning "LED (led) pin C needs a ground (GND) connection." Double-click `Task 2 circuit.url` in the pack folder and press **Open shared circuit**. If the link does not open, use **Import** with `task2-start.json` instead.
- **Task 5 picture.** Already made: copy `module.png` from the pack folder to the desktop. It is a sound sensor module with three pins labelled VCC, GND and OUT. Elera's pin finder detects exactly these three pins.
- Sound on.
- A stopwatch, a printed observer sheet (section 7) and pen. Screen recording is optional and needs the extra consent tick in section 5.
- Run one pilot session with someone outside the study first and fix anything in this script that confused them. Do not count the pilot's data.
- Note the Elera version (the commit shown by `git log -1 --format=%h` at deploy time) in the report. Do not change the app between participants.

T1 runs the lesson's own sketch, which is compiled in advance, so the compile server does not need to be online for this test.

One session takes about 25 to 30 minutes.

### Setting up between tasks

| Before | Researcher does |
|---|---|
| T1 | Fresh private window on the live site. |
| T2 | Open the Task 2 link and press Open shared circuit. |
| T3a | Press the bin icon (Delete all components) and confirm, so only the empty breadboard is left. |
| T3b | Nothing. The participant continues from T3a. |
| T4 | Delete all components, then click **Arduino Uno** in the parts library once. |
| T5 | Nothing. |

## 3b. Running the study online

The sessions can run as remote moderated sessions over Google Meet. The participant uses the live site on their own laptop and shares their screen. The researcher watches, times each task and fills in the observer sheet.

- **Forms.** `Elera_UAT_Forms.gs` in the `UAT pack` folder is a Google Apps Script. Paste it at script.google.com and press Run once. It creates the consent form, the before and after questionnaires (with SUS) as Google Forms, one response spreadsheet that works out each SUS score, module.png in Drive, and one short Google Doc per task card.
- **Task cards.** Paste one card link at a time in the Meet chat. Each card that needs a starting circuit (T2, T3a, T4) has a link that opens it on the live site, so the researcher never has to touch the participant's screen. The between-task setup in section 3 is replaced by these links.
- **Requirements for participants.** A laptop or desktop (not a phone or tablet), Chrome or Edge, a mouse if possible, and a quiet place for 30 minutes.
- **Help levels.** Level 2 becomes a spoken hint that names the area of the screen, since the researcher cannot point.
- **Recording.** Only with the participant's consent in the consent form.

The full remote facilitator guide, the chat messages and the observer and tally sheets are in `Elera_UAT_Pack` (Word and PDF).

## 4. Session script

Read the quoted parts aloud so every participant hears the same thing.

1. **Welcome and consent (3 min).** "Thank you for helping. I am testing a website that teaches people to build electronic circuits. I am testing the website, not you. There are no wrong answers, and anything that is confusing is the website's fault and exactly what I need to find. You can stop at any time without giving a reason." Give them section 5. They sign before anything else happens.
2. **Before questionnaire (2 min).** Section 6, part A.
3. **Thinking aloud (30 s).** "While you work, please say what you are looking at and what you are trying to do. I will stay quiet so I do not influence you. If you are truly stuck, tell me and I will give a small hint."
4. **Tasks (about 18 min, 22 min at most).** Hand over one task card at a time (section 8). Start the stopwatch when they finish reading the card. Stop it when they say they are done or the time limit passes.
5. **After questionnaire (4 min).** Section 6, parts B and C.
6. **One question (1 min).** "What was the most confusing moment?" Write down their words, not your summary.
7. **Thank them.** Do not explain or defend the design during the session.

### Helping rules

Wait at least 60 seconds of no progress, or until they ask. Then give the lowest level that works and tick it on the observer sheet:

| Level | What you say | Counts as |
|---|---|---|
| 0 | Nothing | Completed without help |
| 1 | "What do you think the screen is asking you to do?" (a prompt, no information) | Completed with a prompt |
| 2 | Point to the area of the screen involved | Completed with help |
| 3 | Tell them the action | Not completed independently |

If they pass the time limit, say "That is fine, let's move to the next one" and set up the next task for them.

## 5. Consent form

**Study:** Usability of Elera, a web-based Arduino circuit builder
**Researcher:** ______________________ (Final Year Project, Kulliyyah of ICT, IIUM)
**Supervisor:** ______________________ **Contact:** ______________________

You are invited to try a website that teaches beginners to build electronic circuits, and to tell us what you think of it.

- **What you will do:** answer a short questionnaire, try five short tasks on a laptop while saying your thoughts aloud, then answer a second questionnaire. It takes about 25 minutes.
- **Risks:** none beyond normal computer use. Nothing is real hardware, so nothing can break.
- **Voluntary:** taking part is your choice. You may skip any question or stop at any time, without giving a reason and without any consequence. If you stop, tell us whether we may keep what you have given so far.
- **What we record:** your answers, how long each task took, and the researcher's notes. With your separate permission below, the laptop screen and your voice (not your face).
- **Privacy:** your name appears only on this form, which is kept apart from your answers. Your answers are labelled with a number (P1, P2 ...). Results are reported as group totals and anonymous quotes in the project report and presentation. Recordings are kept on the researcher's password-protected device and deleted after the project is graded.
- **Benefit:** no payment. You may learn a little about electronics.

Please tick:

- [ ] I have read and understood the information above and had my questions answered.
- [ ] I am 18 or older and agree to take part.
- [ ] (Optional) I agree to the screen and my voice being recorded.
- [ ] (Optional) I agree to anonymous quotes from me being used in the report.

Name: ______________________ Signature: ______________________ Date: ____________

Researcher's signature: ______________________ Participant number: P____

## 6. Questionnaires

Participant number: P____

### Part A: before the tasks

1. Age group: 18 to 20 / 21 to 24 / 25 to 34 / 35 or older
2. Field of study or work: ______________________
3. Have you written computer programs before? Never / A little / Regularly
4. How confident are you that you could build a simple circuit that lights an LED?
   1 (not at all) 2 3 4 5 (very confident)
5. How confident are you that you could find and fix a wiring mistake in a simple circuit?
   1 (not at all) 2 3 4 5 (very confident)

### Part B: after the tasks

Questions 4 and 5 from part A again, in the same words, on a fresh page.

### Part C: System Usability Scale

For each statement circle one number: 1 = strongly disagree, 5 = strongly agree.

| # | Statement | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| 1 | I think that I would like to use Elera frequently. | | | | | |
| 2 | I found Elera unnecessarily complex. | | | | | |
| 3 | I thought Elera was easy to use. | | | | | |
| 4 | I think that I would need the support of a technical person to be able to use Elera. | | | | | |
| 5 | I found the various functions in Elera were well integrated. | | | | | |
| 6 | I thought there was too much inconsistency in Elera. | | | | | |
| 7 | I would imagine that most people would learn to use Elera very quickly. | | | | | |
| 8 | I found Elera very cumbersome to use. | | | | | |
| 9 | I felt very confident using Elera. | | | | | |
| 10 | I needed to learn a lot of things before I could get going with Elera. | | | | | |

## 7. Observer sheet

One per participant. Participant: P____ Date: ________ Elera version: ________

| Task | Objective | Time (mm:ss) | Finished? (Y / N / timed out) | Highest help level (0 to 3) | Notes |
|---|---|---|---|---|---|
| T1 Blink lesson and run | 1 | | | | Used Show me / Skip: ___ times |
| T2 Fix the warning | 2 | | | | Read the message first? Y / N |
| T3a Connect without moving | 3, 4 | | | | |
| T3b Tidy and connect | 3, 4 | | | | |
| T4 AI assistant | 5 | | | | Pressed Apply change? Y / N |
| T5 Own part | 6 | | | | Used the pin suggestions? Y / N |

**Task 3 details**

| | T3a | T3b |
|---|---|---|
| Button they pressed first (Auto Wire / Auto Layout / other) | | |
| Right choice? (T3a: Auto Wire, T3b: Auto Layout) | Y / N | Y / N |
| Wires they fixed by hand afterwards | | |
| Validation errors left at the end | | |
| Clarity rating said aloud (1 to 5, T3b only) | | |
| Wires they said look wrong or hard to follow (T3b only) | | |

Notes (time, what they did, what they said). Mark each with C (confusion), E (error), D (delight) or S (suggestion):

________________________________________________________________

________________________________________________________________

________________________________________________________________

## 8. Task cards

Cut these apart and hand them over one at a time. They say what to achieve, not which buttons to press. Finding the buttons is part of what is being tested.

> **Task 1.** You want to learn how to make a light blink. Find the lesson called **Blink** and follow it until the light on the screen blinks.

Limit 6 minutes. Done when the lesson's circuit is finished and the simulated LED blinks. Note whether they used Show me or Skip.

> **Task 2.** *(Open the Task 2 link first.)* This circuit has a mistake. Find out what Elera says is wrong and fix it.

Limit 3 minutes. Done when the LED's warning is gone from the validation bar. Note whether they read the message before acting.

Hand over this help line with both Task 3 cards and leave it on the table:

> **Auto Wire** connects the parts you have already placed. It does not move them.
> **Auto Layout** moves all the parts into a tidy layout, then connects them.

> **Task 3a.** Find an **Arduino Uno**, an **LED** and a **buzzer** in the list of parts and put them on the breadboard, wherever you like. You are happy with where they are. Now connect everything without moving the parts.

Limit 3 minutes. Done when the parts are wired and validation shows no errors. The right tool is Auto Wire. Record the first button they press. If they press Auto Layout, it still finishes the task, but mark "Right choice" as N because their parts were moved.

> **Task 3b.** Now add a **push button** and a **distance sensor (HC-SR04)** anywhere on the empty space around the breadboard. The circuit is now messy. Let Elera arrange everything neatly and connect it. Then tell me: from 1 (very hard) to 5 (very easy), how easy is it to follow each wire from the Arduino to its part? Does any wire look wrong?

Limit 3 minutes. Done when every part is wired, validation shows no errors and they have given the rating. The right tool is Auto Layout. If the circuit goes partly off screen after Auto Layout, note whether they find the fit-to-screen button by themselves.

> **Task 4.** *(The researcher clears the canvas and adds an Arduino Uno.)* Ask the AI assistant to add an LED on pin 9 to your circuit, and let it make the change.

Limit 3 minutes. Done when the assistant has placed and wired the LED, the participant has pressed Apply change, and validation shows no errors. Note the exact words they typed.

> **Task 5.** Elera does not have every part. Make your own part from the picture `module.png` on the desktop. It has three pins: VCC, GND and OUT. Then add it to your circuit.

Limit 4 minutes. Done when the new part, with its three pins named VCC, GND and OUT, is on the canvas. Elera suggests the three pins by itself. Note whether they accept the suggestion or place pins by hand.

## 9. Scoring and reporting

Enter the results in a spreadsheet with one row per participant.

**Effectiveness (Q1).** For each task: completion rate = participants who finished within the limit at help level 0 or 1, divided by all participants. Report level 2 separately as "completed with help". Because each task maps to an objective (Table 1), report the result per objective in Table 4.7 of the report.

**Efficiency (Q2).** Median and range of time on task, counting only those who finished. With this few participants the median is more honest than the mean.

**Auto Wire and Auto Layout (Task 3).** Report how many participants picked the right tool in T3a and in T3b, the total wires fixed by hand, the validation errors left, and the mean clarity rating from T3b. A high clarity rating with no hand fixes shows that the automatic wiring is readable to beginners.

**Satisfaction (Q3).** SUS score per participant:

1. For odd statements (1, 3, 5, 7, 9): answer minus 1.
2. For even statements (2, 4, 6, 8, 10): 5 minus answer.
3. Add the ten results and multiply by 2.5. The score is between 0 and 100.

In a spreadsheet with the ten answers in B2 to K2: `=((B2-1)+(5-C2)+(D2-1)+(5-E2)+(F2-1)+(5-G2)+(H2-1)+(5-I2)+(J2-1)+(5-K2))*2.5`

Report the mean, the lowest and the highest. Around 68 is average, above about 80 is very good, below about 50 signals serious problems. A SUS score is not a percentage.

**Confidence (Q4).** Mean confidence before and after for each of the two confidence questions. With 5 to 8 people, show the per-participant change in a small table rather than claiming statistical significance.

**Problems found.** Go through the observer notes and group the C and E notes that describe the same problem. For each problem record what happened, how many participants hit it, and a severity:

| Severity | Meaning |
|---|---|
| 3 | Stopped someone finishing a task |
| 2 | Caused a long delay or needed help |
| 1 | Brief hesitation, recovered alone |

Sort by severity, then by how many people hit it. That table, with what you changed in response, goes in section 4.3.2 Enhancement of the report.

**Limits to state in the report:** a small convenience sample, a simulated circuit rather than real hardware, the researcher is also the developer (participants tend to be kind), the AI task depends on the provider's reply for that session, and one short session cannot show long-term learning.

## 10. Optional: comparing with Cirkit Designer

Only if time allows. Use a within-subjects design: each participant builds the same Blink circuit in both tools, half starting with Elera and half with Cirkit Designer so that practice does not favour one. Give the Cirkit Designer round a picture of the finished circuit as the goal, since it has no guided lesson. Record time, completion and help level for both, and one SUS form per tool. Sessions grow to about 45 minutes, so use Task 1 only.
