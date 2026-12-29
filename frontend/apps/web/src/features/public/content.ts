/**
 * Everything the public website says. Not in `i18n/en.json`: that file is what a clinic's screens say.
 * Prices are not here either: they are the admin portal's plans, read from the server.
 */
export const SITE = {
  title: 'Medzivo: clinic records and prescriptions',
  contact: 'info@medzivo.net',
  signIn: 'Sign in',
  menu: [
    ['Features', 'features'],
    ['Prescriptions', 'prescriptions'],
    ['Privacy', 'privacy'],
    ['Prices', 'pricing'],
    ['Questions', 'questions'],
  ],

  hero: {
    title: 'Patient records and prescriptions for your clinic',
    body: 'See the patient’s history, write the consultation, and print a prescription on your own letter pad, with instructions in English and Urdu.',
    primary: 'See prices',
    note: 'Works in the browser you already have. Pay by bank transfer.',
    /** The same line once the price list is here: what it costs is the first thing people ask. */
    noteTrial: 'Free for {{days}} days, then from {{price}} a month. Nothing to install.',
    notePrice: 'From {{price}} a month. Nothing to install.',
  },

  features: {
    title: 'Records, consultations, reception and laboratory',
    screens: [
      {
        title: 'The patient’s record',
        body: 'The patient’s allergies stay at the top of the record. Under them are the conditions, medicines, vitals and results, and every past visit, newest first.',
        picture: 'record',
        wide: false,
        alt: 'A patient’s record in Medzivo: an allergy to Amoxicillin at the top, then the patient’s details beside a list of visits, prescriptions and results.',
      },
      {
        title: 'The consultation',
        body: 'Write the notes while the patient talks, starting from your own templates, with the last vitals and results beside you. A signed note is locked. A later correction is added to it, never written over it.',
        picture: 'consultation',
        wide: true,
        alt: 'A consultation being written in Medzivo: complaint, symptoms, history and examination on the left, the last vitals and conditions on the right.',
      },
      {
        title: 'Reception and laboratory',
        body: 'Book by doctor, mark who has arrived and see who is waiting. The laboratory enters its results, a second person checks them, and anything outside the normal range stands out.',
        picture: 'laboratory',
        wide: false,
        alt: 'A laboratory request in Medzivo waiting to be verified: three results with their normal ranges, two of them marked high.',
      },
    ],
    moreTitle: 'Also in every plan',
    more: [
      {
        title: 'Follow-ups',
        body: 'Who should come back, who is overdue, and their phone number.',
      },
      {
        title: 'Documents and letters',
        body: 'Scans, reports and referral letters, kept with the patient.',
      },
      {
        title: 'Reports',
        body: 'Patients, doctors, diagnoses, medicines and laboratory work, on screen, in Excel or as a PDF.',
      },
      {
        title: 'Patient portal',
        body: 'Patients see their appointments and the records you have released to them.',
      },
      {
        title: 'Branches',
        body: 'More than one branch, with a letter pad for each doctor.',
      },
    ],
  },

  prescriptions: {
    title: 'A prescription the patient can read',
    body: 'Choose the medicine, dose and timing once. The printed page carries the instruction in English and in Urdu.',
    items: [
      {
        title: 'Your letter pad',
        body: 'Design it in the app, or print onto the pre-printed paper you already use.',
      },
      {
        title: 'Your templates',
        body: 'Save what you prescribe often, and start from it the next time.',
      },
      {
        title: 'Allergy warning',
        body: 'It appears when a medicine matches an allergy on the patient’s record.',
      },
      {
        title: 'Locked once signed',
        body: 'To change a signed prescription you cancel it and write another. Both stay on the record.',
      },
    ],
  },

  privacy: {
    title: 'Who can see a patient’s record',
    body: 'Every clinic’s records are kept in a database of their own, separate from every other clinic’s.',
    items: [
      {
        title: 'Permissions by role',
        body: 'Reception, nurses, the laboratory and doctors each see only what their role allows.',
      },
      {
        title: 'A list of who looked',
        body: 'You can see who opened a patient’s record, and when.',
      },
      {
        title: 'A record of every change',
        body: 'The audit log keeps what was changed, by whom, and what it said before.',
      },
      {
        title: 'Visits by Medzivo Support',
        body: 'To look into a problem, a named person at Medzivo can open your clinic for an hour at most, and must give a reason. Your settings list every visit.',
      },
    ],
    /** Said only where sign-in uses it (`HostDto.authenticator`). */
    secondStep: {
      title: 'A second step at sign-in',
      body: 'Staff can protect their account with an authenticator app.',
    },
  },

  pricing: {
    title: 'Prices',
    body: 'Every plan has all the features. They differ in how many branches, doctors and users you can add.',
    trial: 'Free for the first {{days}} days. No card needed.',
    month: 'a month',
    plan: 'Plan',
    monthly: 'Price a month',
    loading: 'Loading prices…',
    failed: 'The prices could not be loaded. Refresh the page, or write to info@medzivo.net.',
    none: 'Write to info@medzivo.net for prices.',
    note: 'Pay by bank transfer from the Subscription page in your clinic.',
    branches: 'Branches',
    doctors: 'Doctors',
    users: 'Users',
    noLimit: 'No limit',
  },

  signUp: {
    cta: 'Start free trial',
    title: 'Start your free trial',
    body: 'Send this form and we will email you a link. Open it and your clinic is ready: sign in, then add your doctors and your letter pad.',
    code: 'Clinic’s web address',
    codeEmptyHint:
      'Lowercase letters, numbers and dashes. Your staff open this address to sign in.',
    codeHint: 'Your staff will sign in at',
    businessName: 'Clinic name',
    contactName: 'Your name',
    email: 'Email',
    emailHint: 'The link goes here.',
    phone: 'Phone (optional)',
    plan: 'Plan after the trial',
    planHint: 'You can ask for another plan at any time.',
    submit: 'Email me the link',
    sending: 'Sending…',
    note: 'Your clinic is created when you open the link. We hold the address for two days.',
    codeInvalid: 'Use 3 to 30 lowercase letters, numbers or dashes.',
    required: 'Please fill this in.',
    emailInvalid: 'Enter a full email address, such as name@example.com.',
    failed: 'The form could not be sent. Please try again in a moment.',
    sentTitle: 'Check your email',
    sentBody: 'We sent a link to {{email}}. Open it within two days to create your clinic.',
    sentNote: 'Nothing there after a few minutes? Look in the spam folder.',
    sentWrong:
      'Is that email address wrong? Start again with another web address for now: {{address}} is held for two days. To free it sooner, write to info@medzivo.net.',
    again: 'Start again',
  },

  /** Where the form would be, while new clinics are opened by Medzivo and not by themselves. */
  contactUs: {
    title: 'Get Medzivo for your clinic',
    body: 'Write to us with your clinic’s name, your own name and the plan you would like. We set your clinic up, and reply with how to sign in.',
    cta: 'Write to info@medzivo.net',
    subject: 'A new clinic on Medzivo',
  },

  welcome: {
    pageTitle: 'Medzivo: your clinic',
    workingTitle: 'Setting up your clinic',
    working: 'This can take a minute. Keep this page open: it will show your password.',
    title: 'Your clinic is ready',
    body: 'Your free trial has started. Sign in with these details:',
    address: 'Your clinic',
    username: 'Username',
    password: 'One-time password',
    passwordNote:
      'Copy the password now: this page shows it once. You will choose your own when you sign in.',
    emailed: 'We have emailed these details to you as well.',
    notEmailed:
      'We could not email these details, so keep this page open until you have signed in.',
    go: 'Sign in to your clinic',
    failedTitle: 'This link did not work',
    failedBody: 'Links work once, for two days. Sign up again to get a new one.',
    /** Said with every spent link: the likeliest reason is that it already did its work. */
    usedBefore:
      'Have you opened it before? Then your clinic may be ready: look for our other email, with the sign-in details.',
    noToken: 'Part of the link is missing. Open the whole link from the email we sent you.',
    again: 'Sign up again',
    lostTitle: 'We did not get an answer',
    lostBody:
      'Your clinic may be ready all the same: look for an email from us with the sign-in details. If there is none, try again, or write to info@medzivo.net.',
    retry: 'Try again',
  },

  faq: {
    title: 'Questions',
    items: [
      {
        question: 'Do we need to install anything?',
        answer:
          'No. It runs in a browser such as Chrome or Edge, on a computer, tablet or phone. You need an internet connection while you work.',
      },
      {
        question: 'What happens after the trial?',
        answer:
          'Pay for a plan by bank transfer to carry on. If a payment is late you have some extra days; after that you can still read your records, but not add to them, until the payment is recorded.',
        /** What is asked instead while there is no trial to sign up for. */
        withoutTrial: {
          question: 'What happens if a payment is late?',
          answer:
            'You have some extra days. After that you can still read your records, but not add to them, until the payment is recorded.',
        },
      },
      {
        question: 'How do we pay?',
        answer:
          'Open Settings, then Subscription. You will find our bank account there. Send the transfer, attach the slip, and we update your plan when the payment arrives.',
      },
      {
        question: 'Can we take our data out?',
        answer: 'Yes. Lists and reports can be saved as Excel or PDF files.',
      },
      {
        question: 'Does it handle patient billing or medicine stock?',
        answer:
          'No. Medzivo covers the medical record: appointments, consultations, prescriptions, laboratory and documents.',
      },
    ],
  },
} as const;
