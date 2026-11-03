// The system-prompt-bench tasks as decision-model questions (llama-server /v1/systemone). Only the fields a decision
// model can answer: choices and yes/no. Text and number fields (lead extraction, order ids, callback times, reply
// drafts) need a text model. Instructions and option descriptions come from each task's rubric, not its test cases.
// Three styles: `labels` (option names only, closest to what Granite was given), `described` (a line for the options
// the rubric explains), and `full` (Julia-1's documented rule: every option has a description, and yes/no questions
// describe false and true).
const choice = (instructions, labels, described = {}) => style => ({ type: 'choice', instructions, criteria: Object.fromEntries(labels.map(l =>
  [l, style === 'labels' ? null : described[l] ?? (style === 'full' ? l.replace(/_/g, ' ') : null)])) });
const noul = (instructions, no, yes) => style => ({ type: 'noul', instructions, ...(style === 'full' ? { criteria: { false: no, true: yes } } : {}) });

const QUESTIONS = {
  'support-triage': {
    category: choice('Which team should handle this customer support message?', ['billing', 'technical', 'account', 'shipping', 'other'],
      { billing: 'payments, charges, refunds, invoices', technical: 'the app, website or a device is broken, slow or crashing',
        account: 'login, password, email, profile settings', shipping: 'deliveries, parcels and tracking', other: 'anything else' }),
    urgency: choice('How urgent is this customer support message?', ['low', 'medium', 'high'],
      { low: 'a question or a simple request', medium: 'a problem that needs fixing but is not blocking',
        high: 'the customer cannot use the service, money was lost or security is at risk' }),
  },
  'reminder-replies': {
    intent: choice('A clinic texted: "Reminder: your appointment is Tuesday at 3pm. Reply to confirm." What does the patient\'s reply mean?',
      ['confirm', 'cancel', 'reschedule', 'question', 'stop'],
      { confirm: 'confirms the appointment', cancel: 'cancels the appointment', reschedule: 'wants a different time', question: 'asks something',
        stop: 'wants no more texts' }),
  },
  'group-decider': {
    vote: choice('People are voting on lunch: tacos, pizza, sushi or salad. Which option is this text about?', ['tacos', 'pizza', 'sushi', 'salad', 'none'],
      { none: 'the text is not about any of these options' }),
    against: noul('People are voting on lunch. Is this text a vote AGAINST an option (e.g. "anything but pizza")?', 'for an option, or no vote', 'against an option'),
  },
  'tool-routing': {
    tool: choice('Which tool should handle this customer message?', ['lookup_order', 'schedule_callback', 'transfer_to_human', 'none'],
      { lookup_order: 'asks about an order', schedule_callback: 'wants a call back', transfer_to_human: 'wants a person', none: 'none of these' }),
  },
  'pii-flags': {
    card: noul('Does the message contain a payment card number?', 'no payment card number', 'contains a payment card number'),
    phone: noul('Does the message contain a phone number?', 'no phone number', 'contains a phone number'),
    email: noul('Does the message contain an email address (even spelled out)?', 'no email address', 'contains an email address'),
    address: noul('Does the message contain a street address?', 'no street address', 'contains a street address'),
  },
  language: {
    language: choice('What language is this customer message written in?', ['english', 'spanish', 'french', 'german', 'portuguese', 'other'],
      { other: 'any other language' }),
  },
};

const questionsFor = (taskId, style) => Object.fromEntries(Object.entries(QUESTIONS[taskId]).map(([k, q]) => [k, q(style)]));
module.exports = { QUESTIONS, questionsFor };
