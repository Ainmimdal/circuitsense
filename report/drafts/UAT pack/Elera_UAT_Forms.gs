/**
 * Elera UAT: creates everything for the online user acceptance test in one run.
 *
 * How to use (about 2 minutes, once):
 *   1. Go to https://script.google.com and press "New project".
 *   2. Delete the sample code, paste this whole file, press Save.
 *   3. Press Run (function: createEleraUat). Approve the permissions Google asks for.
 *   4. Open "Execution log". It lists every link. The same links are in the
 *      "Links" tab of the response spreadsheet, inside the Drive folder "Elera UAT".
 *
 * It creates, in a new Drive folder "Elera UAT":
 *   - Form 1: Consent (name and consent ticks, kept apart from the answers)
 *   - Form 2: Before the tasks (background and two confidence questions)
 *   - Form 3: After the tasks (the same confidence questions, SUS, one open question)
 *   - One spreadsheet "Elera UAT responses" that collects all three forms, plus a
 *     "SUS scores" tab that works out each participant's SUS score by itself
 *   - module.png (the Task 5 picture) with a download link for participants
 *   - Six short Google Docs, one per task card, each with its own short link to
 *     paste in the Meet chat. The circuit each task starts from opens from a link inside the card.
 * Running it again makes a second, separate set. Delete the old folder if you do.
 */

var MODULE_PNG = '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';

function createEleraUat() {
  var folder = DriveApp.createFolder('Elera UAT');
  var ss = SpreadsheetApp.create('Elera UAT responses');
  moveToFolder_(ss.getId(), folder);

  var participant = 'Participant number (the researcher will tell you, for example P1)';

  // ---------- Form 1: consent ----------
  var consent = FormApp.create('Elera user test: consent form');
  consent.setDescription(
    'Study: Usability of Elera, a web-based Arduino circuit builder. Final Year Project, Kulliyyah of ICT, IIUM.\n\n' +
    'Purpose: to find out whether people who are new to electronics can use Elera to build a working Arduino circuit, and to get feedback on the design from people who already know electronics.\n\n' +
    'Who can take part: any adult, whatever your experience with electronics. Elera is built for complete beginners, so most participants have never wired a circuit. A few participants who study or work with electronics also take part to give expert feedback. Both are welcome, and there is no right level of experience.\n\n' +
    'What you will do: join a Google Meet call, answer a short questionnaire, try five short tasks on the Elera website on your own laptop while sharing your screen and saying your thoughts aloud, then answer a second questionnaire. It takes about 30 minutes.\n\n' +
    'Risks: none beyond normal computer use. Nothing is real hardware, so nothing can break.\n\n' +
    'Voluntary: taking part is your choice. You may skip any question or stop at any time, without giving a reason and without any consequence.\n\n' +
    'What we record: your answers, how long each task took, and the researcher\'s notes. Elera also records what you click and how long each task takes, linked to the test account you create. With your separate permission below, a recording of your shared screen and your voice (not your camera).\n\n' +
    'Privacy: your name is kept only in this form, apart from your answers. Your answers are labelled with a number (P1, P2 ...). Results are reported as group totals and anonymous quotes in the project report. Recordings are deleted after the project is graded.\n\n' +
    'Benefit: no payment. You may learn a little about electronics.');
  consent.setCollectEmail(false);
  consent.addTextItem().setTitle('Full name').setRequired(true);
  consent.addTextItem().setTitle(participant).setRequired(true);
  consent.addCheckboxItem().setTitle('I have read and understood the information above, including that Elera records my clicks and task times, and had my questions answered.')
    .setChoiceValues(['Yes']).setRequired(true);
  consent.addCheckboxItem().setTitle('I am 18 or older and agree to take part.')
    .setChoiceValues(['Yes']).setRequired(true);
  consent.addMultipleChoiceItem().setTitle('May the researcher record my shared screen and my voice during the call?')
    .setChoiceValues(['Yes', 'No']).setRequired(true);
  consent.addMultipleChoiceItem().setTitle('May anonymous quotes from me be used in the report?')
    .setChoiceValues(['Yes', 'No']).setRequired(true);
  consent.addMultipleChoiceItem()
    .setTitle('Have you ever connected parts on a breadboard or programmed an Arduino?')
    .setHelpText('Any answer is fine. It only tells us whether your results go in the beginner group or the experienced group.')
    .setChoiceValues(['No, never', 'Yes, a little', 'Yes, I study or work with electronics']).setRequired(true);
  consent.setConfirmationMessage('Thank you. Please go back to the Google Meet call.');

  // ---------- Form 2: before the tasks ----------
  var before = FormApp.create('Elera user test: before the tasks');
  before.setDescription('Please answer before you start the tasks. There are no right or wrong answers.');
  before.addTextItem().setTitle(participant).setRequired(true);
  before.addMultipleChoiceItem().setTitle('Age group')
    .setChoiceValues(['18 to 20', '21 to 24', '25 to 34', '35 or older']).setRequired(true);
  before.addTextItem().setTitle('Field of study or work').setRequired(true);
  before.addMultipleChoiceItem().setTitle('Have you written computer programs before?')
    .setChoiceValues(['Never', 'A little', 'Regularly']).setRequired(true);
  addConfidence_(before);
  before.setConfirmationMessage('Thank you. Please go back to the Google Meet call.');

  // ---------- Form 3: after the tasks ----------
  var after = FormApp.create('Elera user test: after the tasks');
  after.setDescription('Please answer now that you have finished the tasks.');
  after.addTextItem().setTitle(participant).setRequired(true);
  addConfidence_(after);
  after.addSectionHeaderItem().setTitle('About Elera')
    .setHelpText('For each statement choose 1 (strongly disagree) to 5 (strongly agree).');
  var sus = [
    'I think that I would like to use Elera frequently.',
    'I found Elera unnecessarily complex.',
    'I thought Elera was easy to use.',
    'I think that I would need the support of a technical person to be able to use Elera.',
    'I found the various functions in Elera were well integrated.',
    'I thought there was too much inconsistency in Elera.',
    'I would imagine that most people would learn to use Elera very quickly.',
    'I found Elera very cumbersome to use.',
    'I felt very confident using Elera.',
    'I needed to learn a lot of things before I could get going with Elera.'
  ];
  sus.forEach(function (text, i) {
    after.addScaleItem().setTitle((i + 1) + '. ' + text).setBounds(1, 5)
      .setLabels('Strongly disagree', 'Strongly agree').setRequired(true);
  });
  after.addParagraphTextItem().setTitle('What was the most confusing moment? (optional)');
  after.setConfirmationMessage('Thank you for taking part.');

  // ---------- one spreadsheet for all three ----------
  var forms = [[consent, 'Consent'], [before, 'Before'], [after, 'After']];
  forms.forEach(function (pair) {
    pair[0].setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
    pair[0].setShowLinkToRespondAgain(false);
    moveToFolder_(pair[0].getId(), folder);
  });
  SpreadsheetApp.flush();
  Utilities.sleep(2000);
  ss = SpreadsheetApp.openById(ss.getId());
  ss.getSheets().forEach(function (sheet) {
    var url = sheet.getFormUrl();
    if (!url) return;
    forms.forEach(function (pair) {
      if (url.indexOf(pair[0].getId()) !== -1) {
        try { sheet.setName(pair[1]); } catch (e) { /* keep Google's name */ }
      }
    });
  });

  // SUS score per participant. After tab: A time, B participant, C-D confidence, E-N SUS 1-10.
  var susSheet = ss.insertSheet('SUS scores');
  susSheet.getRange('A1:B1').setValues([['Participant', 'SUS score (0 to 100)']]).setFontWeight('bold');
  susSheet.getRange('A2').setFormula("=ARRAYFORMULA(IF(After!B2:B=\"\",,After!B2:B))");
  susSheet.getRange('B2').setFormula("=ARRAYFORMULA(IF(After!B2:B=\"\",,((After!E2:E-1)+(5-After!F2:F)+(After!G2:G-1)+(5-After!H2:H)+(After!I2:I-1)+(5-After!J2:J)+(After!K2:K-1)+(5-After!L2:L)+(After!M2:M-1)+(5-After!N2:N))*2.5))");
  susSheet.getRange('D1').setValue('Mean SUS').setFontWeight('bold');
  susSheet.getRange('D2').setFormula('=IFERROR(AVERAGE(B2:B),"")');
  susSheet.getRange('F1:H1').setValues([['Confidence', 'Mean before', 'Mean after']]).setFontWeight('bold');
  susSheet.getRange('F2:H3').setValues([
    ['Build an LED circuit', '=IFERROR(AVERAGE(Before!F2:F),"")', '=IFERROR(AVERAGE(After!C2:C),"")'],
    ['Find and fix a wiring mistake', '=IFERROR(AVERAGE(Before!G2:G),"")', '=IFERROR(AVERAGE(After!D2:D),"")']
  ]);
  susSheet.autoResizeColumns(1, 8);

  // Task 5 picture
  var png = DriveApp.createFile(Utilities.newBlob(Utilities.base64Decode(MODULE_PNG), 'image/png', 'module.png'));
  png.moveTo(folder);
  var pngLink = 'https://drive.google.com/uc?export=download&id=' + png.getId();
  try {
    png.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {
    pngLink += '  (could not share it with "anyone with the link": share module.png by hand in Drive)';
  }

  var cardFolder = folder.createFolder('Task cards');
  var cardLinks = taskCards_(pngLink.split(' ')[0]).map(function (card) {
    return [card[0] + ' card', makeCard_(cardFolder, card), 'Paste in the Meet chat when you start ' + card[0]];
  });

  var links = [
    ['What', 'Link', 'When'],
    ['Consent form', consent.getPublishedUrl(), 'Send before the call, or at the start'],
    ['Before questionnaire', before.getPublishedUrl(), 'Start of the call'],
    ['After questionnaire and SUS', after.getPublishedUrl(), 'After the last task'],
    ['Task 5 picture (module.png)', pngLink, 'Already linked inside the Task 5 card'],
    ['Response spreadsheet', ss.getUrl(), 'For you only'],
    ['Drive folder', folder.getUrl(), 'For you only']
  ].concat(cardLinks);
  var linkSheet = ss.insertSheet('Links', 0);
  linkSheet.getRange(1, 1, links.length, 3).setValues(links);
  linkSheet.getRange('A1:C1').setFontWeight('bold');
  linkSheet.autoResizeColumns(1, 3);
  links.slice(1).forEach(function (row) { Logger.log(row[0] + ': ' + row[1]); });
}

// Task cards. Each becomes a small Google Doc with a short link to paste in the Meet chat.
var TASK2_LINK = 'https://circuitsense.imad-addin.workers.dev/#p=rZNNb-MgEIb_y-wVKkMSqcttP6Q2e-hxL6sciMEJks2gATeNIv_3FTibOnFXlXbrkzUw8Dye1yeI9d52-qel6NCDWjKIPTW6thHUrxM4Awq2ZLXZoibDBTBIx2CvqsDA2MZ5lxz6de7Y67bhk7ZlVeVG0j42SB2oE7yAWlQMjqCEZECYdCoE1TBsGNTYBfTWpwlG73F-kybTO498XGwQUyDnU1lryFp1vSEQBkvJZb3TwCC0urad9SkjncVyW96K0Y1IBXYpC-x9NdzQsjMeiTkd2ehiQpqh6RenW768JYJn3faZQcoK_oJ3ng9cJrV-Y0YTQgZb543zu3KBAAWPK2Ag88tnGF4FWvvGJMfiNXxrDZd3qzl9jS1S0TYfRC_ub_i_gYIHkdP0Jb8VgQ2Dg6NpYg985ws3YTe5_JIqHpyHScrWr_kKbhR_ePp-J7JFwjk-32P7jkPeUepfn2Q-5s-3-STKUyz7ZPPZHZp8tu5TBjjoY0A3Jn8z3Eb2Mq0Dj273f4pi8RF-P1ZXelKaRfl__k1vM6v8Bg';
var TASK3_LINK = 'https://circuitsense.imad-addin.workers.dev/#p=VY5BCsIwEEXv8tcppNpVbuAF3EgXaTOhAZsJk4iWkLtLxIXu_vvw4FXkdaPdXkly4AgzKeSHeLtShrlVBAeDRci6ha24YYRCORL9vVBw5EMMJXC8dGOzdz_8aJPWXRQbs2fZYSpeMGetcMCMJwXhYsunQLc2K6y8J44US8-YFZ5B6DuTcCIpoXNt7Q0';
var TASK4_LINK = 'https://circuitsense.imad-addin.workers.dev/#p=ZZDBagMxDET_RWcvOOkeiv-gP9BLycFZy0SQlYyspQ2L_73Y6SFprpoZ5o12qMsF1_iJWkkYwuygbprjghXC1w6UIMBZMaazRE3TARzYreDTFRwkzMRkJPzRE5d4zdNDbPa-BzVyzaIrhB1-ILx5BzcIh6MDFYs2CHxrJweLrEUY2R4wNpbXpqhpI5bpLmYRK0psQ8uKGJ4NRaWgGvV5e3NQrnHBFdk60t-wHutWqXRHGrDzccC--_ZK-006_nX6X9B-AQ';
var HELP_LINE = ['Auto Wire connects the parts you have already placed. It does not move them.',
  'Auto Layout moves all the parts into a tidy layout, then connects them.'];

function taskCards_(pngLink) {
  var newTab = 'Open this link in a new tab. If Elera asks, press "Open shared circuit".';
  return [
    ['Task 1', ['You want to learn how to make a light blink.',
      'Find the lesson called Blink and follow it until the light on the screen blinks.'], null],
    ['Task 2', [newTab, 'This circuit has a mistake. Find out what Elera says is wrong and fix it.'], TASK2_LINK],
    ['Task 3a', [newTab, 'Find an Arduino Uno, an LED and a buzzer in the list of parts and put them on the breadboard, wherever you like.',
      'You are happy with where they are. Now connect everything without moving the parts.', '', 'Help:'].concat(HELP_LINE), TASK3_LINK],
    ['Task 3b', ['Stay in the same circuit.', 'Add a push button and a distance sensor (HC-SR04) anywhere on the empty space around the breadboard.',
      'The circuit is now messy. Let Elera arrange everything neatly and connect it.',
      'Then tell the researcher: from 1 (very hard) to 5 (very easy), how easy is it to follow each wire from the Arduino to its part? Does any wire look wrong?',
      '', 'Help:'].concat(HELP_LINE), null],
    ['Task 4', [newTab, 'Ask the AI assistant to add an LED on pin 9 to your circuit, and let it make the change.'], TASK4_LINK],
    ['Task 5', ['First download the picture module.png with the link below and save it on your laptop.',
      'Elera does not have every part. Make your own part from the picture module.png.',
      'It has three pins: VCC, GND and OUT. Then add it to your circuit.'], pngLink]
  ];
}

function makeCard_(folder, card) {
  var doc = DocumentApp.create('Elera UAT ' + card[0]);
  var body = doc.getBody();
  body.appendParagraph(card[0]).setHeading(DocumentApp.ParagraphHeading.HEADING1);
  card[1].forEach(function (line) {
    body.appendParagraph(line).editAsText().setFontSize(14);
  });
  if (card[2]) {
    var p = body.appendParagraph(card[0] === 'Task 5' ? 'Download module.png' : 'Open the circuit for ' + card[0]);
    p.editAsText().setFontSize(16).setBold(true).setLinkUrl(card[2]);
  }
  var first = body.getChild(0);
  if (first.getType() === DocumentApp.ElementType.PARAGRAPH && first.asParagraph().getText() === '') body.removeChild(first);
  doc.saveAndClose();
  var file = DriveApp.getFileById(doc.getId());
  file.moveTo(folder);
  try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) { }
  return doc.getUrl();
}

function addConfidence_(form) {
  form.addScaleItem().setTitle('How confident are you that you could build a simple circuit that lights an LED?')
    .setBounds(1, 5).setLabels('Not at all', 'Very confident').setRequired(true);
  form.addScaleItem().setTitle('How confident are you that you could find and fix a wiring mistake in a simple circuit?')
    .setBounds(1, 5).setLabels('Not at all', 'Very confident').setRequired(true);
}

function moveToFolder_(id, folder) {
  DriveApp.getFileById(id).moveTo(folder);
}
