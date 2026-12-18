# Elera beginner user study

Everything needed to run the user acceptance test (UAT) of Elera with people who have never built a circuit: the plan, the session script, the tasks, the consent form, the questionnaires and how to score them. Print sections 5 to 8 once per participant.

The test has five tasks. Each of the six project objectives in Chapter 1 of the report is covered by at least one task, so the UAT checks the main features of the system and not only the lessons.

Check your department's requirements before recruiting. Some faculties need supervisor sign-off or an ethics form for any study with human participants, and participants under 18 need a parent's or guardian's consent.

## 1. What the study answers

| # | Question | Measured by |
|---|---|---|
| Q1 | Can a complete beginner use each main feature of Elera without help? | Task completion and help level, one task per objective (Table 1) |
| Q2 | How long does it take, and where do they get stuck? | Time on task, observer notes |
| Q3 | Do they find it usable? | System Usability Scale (SUS) |
| Q4 | Do they come away more confident? | Confidence before and after (1 to 5) |

**Table 1. Tasks and the objectives they cover**

| Task | Objective covered | What the participant does | Limit |
|---|---|---|---|
| T1 | 1. Circuit builder (with the guided lessons) | Builds the Blink lesson by placing and wiring parts, then runs it | 6 min |
| T2 | 2. Real-time validation | Reads a validation message and fixes the wiring mistake it describes | 3 min |
| T3 | 3. Auto Wire and 4. Component library | Finds a buzzer in the parts library, adds it and lets Auto Wire connect it | 3 min |
| T4 | 5. AI assistant | Asks the assistant to add an LED on pin 9 and accepts the change | 3 min |
| T5 | 6. Component builder | Makes a custom part from a picture and adds it to the circuit | 5 min |

Targets for the report (confirm with your supervisor): at least 80% of participants complete each task without help, a mean SUS of 68 or more (68 is the commonly cited average across systems), and a rise in mean confidence.

## 2. Participants

- **How many:** 5 to 8. Five already show most usability problems. Confirm the number with your supervisor.
- **Who:** adults with no electronics experience: never used an Arduino or a breadboard, never used Tinkercad Circuits, Wokwi, Fritzing or Cirkit Designer. Programming experience is fine but record it.
- **Screening question:** "Have you ever connected parts on a breadboard or programmed an Arduino?" If yes, thank them and do not include them.
- Do not use friends who have watched you build Elera.

## 3. Setup

- A laptop with a mouse (trackpads make dragging harder and would measure the trackpad, not Elera), Chrome or Edge, screen at 1366x768 or larger.
- Elera open on the deployed site in a fresh private window for each participant, so no earlier project or tutorial state carries over.
- **AI key (for T4).** Before each participant, open the AI assistant, enter your own API key and pick the model. Leave the action mode on "Ask before applying". The key stays in that browser session only, so it has to be entered again in every new private window. Participants never see or handle the key. Close the window after the session so the key is cleared.
- **Task 2 circuit.** Prepare once: build the Blink circuit and delete the wire from the LED's short leg (C) to the ground rail. Elera then warns that the LED's pin C is not connected. Use the "Copy a link to this circuit" button and keep the link. Open it in a new tab just before T2.
- **Task 5 picture.** Put a clear photo of a small three-pin module (for example a sound sensor with pins labelled VCC, GND and OUT) on the desktop as `module.png`.
- Sound on.
- A stopwatch, a printed observer sheet (section 7) and pen. Screen recording is optional and needs the extra consent tick in section 5.
- Run one pilot session with someone outside the study first and fix anything in this script that confused them. Do not count the pilot's data.
- Note the Elera version (the commit shown by `git log -1 --format=%h` at deploy time) in the report. Do not change the app between participants.

T1 runs the lesson's own sketch, which is compiled in advance, so the compile server does not need to be online for this test.

One session takes about 25 minutes.

## 4. Session script

Read the quoted parts aloud so every participant hears the same thing.

1. **Welcome and consent (3 min).** "Thank you for helping. I am testing a website that teaches people to build electronic circuits. I am testing the website, not you. There are no wrong answers, and anything that is confusing is the website's fault and exactly what I need to find. You can stop at any time without giving a reason." Give them section 5. They sign before anything else happens.
2. **Before questionnaire (2 min).** Section 6, part A.
3. **Thinking aloud (30 s).** "While you work, please say what you are looking at and what you are trying to do. I will stay quiet so I do not influence you. If you are truly stuck, tell me and I will give a small hint."
4. **Tasks (about 15 min, 20 min at most).** Hand over one task card at a time (section 8). Start the stopwatch when they finish reading the card. Stop it when they say they are done or the time limit passes.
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
| T1 Blink lesson and run | 1 | | | | |
| T2 Fix the warning | 2 | | | | |
| T3 Buzzer with Auto Wire | 3, 4 | | | | Found buzzer by search / by browsing |
| T4 AI assistant | 5 | | | | Pressed Apply change? Y / N |
| T5 Own part | 6 | | | | Used the pin suggestions? Y / N |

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

> **Task 3.** Start a new, empty circuit. Find a **buzzer** in the list of parts, add it next to the Arduino, then let Elera connect it for you.

Limit 3 minutes. Done when the buzzer is wired to a digital pin and GND by Auto Wire and validation shows no errors. If they wire it by hand instead, it counts as finished but note it, since Auto Wire was not used.

> **Task 4.** Ask the AI assistant to add an LED on pin 9 to your circuit, and let it make the change.

Limit 3 minutes. Done when the assistant has placed and wired the LED, the participant has pressed Apply change, and validation shows no errors. Note the exact words they typed.

> **Task 5.** Elera does not have every part. Make your own part from the picture `module.png` on the desktop. It has three pins: VCC, GND and OUT. Then add it to your circuit.

Limit 5 minutes. Done when the new part, with its three pins named, is on the canvas.

## 9. Scoring and reporting

Enter the results in a spreadsheet with one row per participant.

**Effectiveness (Q1).** For each task: completion rate = participants who finished within the limit at help level 0 or 1, divided by all participants. Report level 2 separately as "completed with help". Because each task maps to an objective (Table 1), report the result per objective in Table 4.7 of the report.

**Efficiency (Q2).** Median and range of time on task, counting only those who finished. With this few participants the median is more honest than the mean.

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
