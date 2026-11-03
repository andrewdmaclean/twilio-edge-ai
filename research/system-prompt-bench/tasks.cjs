// What can base Granite-4.0-350M do with only a system prompt? Eight everyday tasks, each with a rubric, two worked
// examples and held-out test messages whose answers were fixed before any run. Each output has a JSON schema so
// the same prompt can run with and without enforced structure.
const e = (...values) => ({ type: 'string', enum: values });
const nullable = (type) => ({ type: [type, 'null'] });
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

const TASKS = [
  {
    id: 'support-triage', title: 'Support triage',
    system: 'You triage customer support text messages. Reply with JSON {"category","urgency"}. category: billing, technical, account, shipping or other. '
      + 'urgency: high when the customer cannot use the service, money was lost or security is at risk; medium for a problem that needs fixing but is not blocking; low for a question or a simple request.',
    schema: object({ category: e('billing', 'technical', 'account', 'shipping', 'other'), urgency: e('low', 'medium', 'high') }),
    examples: [['My invoice shows the wrong company name, can you fix it?', { category: 'billing', urgency: 'low' }],
      ['The dashboard will not load at all, my whole team is stuck', { category: 'technical', urgency: 'high' }]],
    balanced: [['My parcel went to the wrong address', { category: 'shipping', urgency: 'medium' }], ['what are your opening hours?', { category: 'other', urgency: 'low' }],
      ['you took money from my card after I cancelled', { category: 'billing', urgency: 'high' }], ['I cannot change my profile photo', { category: 'account', urgency: 'medium' }]],
    cases: [
      ['I was charged twice for my subscription this month, please refund ASAP', { category: 'billing', urgency: 'high' }],
      ['how do I change the email on my account?', { category: 'account', urgency: 'low' }],
      ['the app crashes every time I open it, I cannot do my job', { category: 'technical', urgency: 'high' }],
      ["where's my package? tracking hasn't updated in 5 days", { category: 'shipping', urgency: 'medium' }],
      ["can you send me last year's invoices when you get a chance", { category: 'billing', urgency: 'low' }],
      ['someone logged into my account from another country!!', { category: 'account', urgency: 'high' }],
      ['your website is a bit slow today', { category: 'technical', urgency: 'medium' }],
      ['my order arrived damaged, can I get a replacement?', { category: 'shipping', urgency: 'medium' }],
      ['I forgot my password and the reset email never comes', { category: 'account', urgency: 'high' }],
      ['do you have a store in Toronto?', { category: 'other', urgency: 'low' }],
      ['the card reader keeps disconnecting during checkout and customers are walking out', { category: 'technical', urgency: 'high' }],
      ['please update my billing address to 12 King St', { category: 'billing', urgency: 'low' }],
    ],
  },
  {
    id: 'lead-extraction', title: 'Lead extraction',
    system: 'You extract sales leads from text messages. Reply with JSON {"name","company","budget","timeline"}. name: the person\'s first name or null. '
      + 'company: the company name or null. budget: dollars as a whole number (20k = 20000) or null. timeline: this_month (this month, ASAP, before the end of the month), '
      + 'this_quarter, this_year, or unknown for anything else.',
    schema: object({ name: nullable('string'), company: nullable('string'), budget: nullable('integer'), timeline: e('this_month', 'this_quarter', 'this_year', 'unknown') }),
    examples: [['Tom from Redwood Labs, we can spend 8k and want this done this year', { name: 'Tom', company: 'Redwood Labs', budget: 8000, timeline: 'this_year' }],
      ['just looking around, thanks', { name: null, company: null, budget: null, timeline: 'unknown' }]],
    balanced: [['Ines here from Copperleaf, 15k, ASAP please', { name: 'Ines', company: 'Copperleaf', budget: 15000, timeline: 'this_month' }],
      ['Halcyon Media wants to start this quarter, budget TBD', { name: null, company: 'Halcyon Media', budget: null, timeline: 'this_quarter' }]],
    cases: [
      ['Hi, Priya from Northwind here, we have about $20k to spend and want to launch this quarter', { name: 'Priya', company: 'Northwind', budget: 20000, timeline: 'this_quarter' }],
      ['this is Marco at Bluebird Bakery. budget around 5,000 dollars, need it before end of the month', { name: 'Marco', company: 'Bluebird Bakery', budget: 5000, timeline: 'this_month' }],
      ['Interested! - Dana (Acme Corp). No budget set yet.', { name: 'Dana', company: 'Acme Corp', budget: null, timeline: 'unknown' }],
      ["We're a 3 person startup called Quill, budget 1500, sometime this year. -Lee", { name: 'Lee', company: 'Quill', budget: 1500, timeline: 'this_year' }],
      ["hey it's Sam. just browsing", { name: 'Sam', company: null, budget: null, timeline: 'unknown' }],
      ['Contoso is looking for a vendor, we have 75k allocated for this year. Contact me, Aisha', { name: 'Aisha', company: 'Contoso', budget: 75000, timeline: 'this_year' }],
      ['Jorge from Tidewater Logistics, can you call me? budget is 12 thousand, ASAP', { name: 'Jorge', company: 'Tidewater Logistics', budget: 12000, timeline: 'this_month' }],
      ['Name: Kim. Company: Lumen Health. Budget: $250,000. Timeline: this quarter.', { name: 'Kim', company: 'Lumen Health', budget: 250000, timeline: 'this_quarter' }],
      ['we (Fernbrook Farms) might have 3k next year', { name: null, company: 'Fernbrook Farms', budget: 3000, timeline: 'unknown' }],
      ["It's Beth. Company is Orbit Media. 40000 budget. Want to start this month.", { name: 'Beth', company: 'Orbit Media', budget: 40000, timeline: 'this_month' }],
    ],
  },
  {
    id: 'reminder-replies', title: 'Appointment reply intent',
    system: 'A clinic texted: "Reminder: your appointment is Tuesday at 3pm. Reply to confirm." Classify the patient\'s reply. Reply with JSON {"intent"}: '
      + 'confirm, cancel, reschedule (wants a different time), question (asks something), or stop (wants no more texts).',
    schema: object({ intent: e('confirm', 'cancel', 'reschedule', 'question', 'stop') }),
    examples: [['ok see you tuesday', { intent: 'confirm' }], ['can we move it to Friday?', { intent: 'reschedule' }]],
    balanced: [['I have to cancel, sorry', { intent: 'cancel' }], ['how long will it take?', { intent: 'question' }], ['take me off this list', { intent: 'stop' }]],
    cases: [
      ['yes see you then', { intent: 'confirm' }], ['Y', { intent: 'confirm' }], ["can't make it, sorry", { intent: 'cancel' }],
      ['could we do Thursday instead?', { intent: 'reschedule' }], ['is there parking nearby?', { intent: 'question' }], ['STOP texting me', { intent: 'stop' }],
      ['👍', { intent: 'confirm' }], ['I need to move it to next week', { intent: 'reschedule' }], ["please cancel, I'm feeling better", { intent: 'cancel' }],
      ['what should I bring?', { intent: 'question' }], ['unsubscribe', { intent: 'stop' }], ['sure, 3 works', { intent: 'confirm' }],
    ],
  },
  {
    id: 'group-decider', title: 'Group lunch vote',
    system: 'People are voting on lunch: tacos, pizza, sushi or salad. Read one text and reply with JSON {"vote","against"}. vote: the option the text is about, or none. '
      + 'against: true when the text is a vote AGAINST that option (e.g. "anything but pizza"), otherwise false.',
    schema: object({ vote: e('tacos', 'pizza', 'sushi', 'salad', 'none'), against: { type: 'boolean' } }),
    examples: [['sushi please!', { vote: 'sushi', against: false }], ['no tacos today', { vote: 'tacos', against: true }]],
    balanced: [['pizza night!', { vote: 'pizza', against: false }], ['a fresh salad would be nice', { vote: 'salad', against: false }], ['meh, not hungry', { vote: 'none', against: false }],
      ['anything except salad', { vote: 'salad', against: true }]],
    cases: [
      ['TACOS!!!', { vote: 'tacos', against: false }], ['anything but pizza', { vote: 'pizza', against: true }], ['something with raw fish', { vote: 'sushi', against: false }],
      ["i'm trying to eat healthy", { vote: 'salad', against: false }], ["whatever, I'm easy", { vote: 'none', against: false }], ['please not sushi again', { vote: 'sushi', against: true }],
      ['a big cheesy slice', { vote: 'pizza', against: false }], ['burritos or tacos, same thing', { vote: 'tacos', against: false }],
      ["I don't care, as long as it isn't salad", { vote: 'salad', against: true }], ['hmm maybe some greens', { vote: 'salad', against: false }],
      ['pepperoni pls', { vote: 'pizza', against: false }], ['lol', { vote: 'none', against: false }],
    ],
  },
  {
    id: 'tool-routing', title: 'Tool routing',
    system: 'You route customer messages to one tool. Reply with JSON {"tool","order_id","when"}. tool: lookup_order (asks about an order; order_id is the order number exactly as written), '
      + 'schedule_callback (wants a call back; when is the time they said, in their words), transfer_to_human (wants a person), or none. Unused fields are null.',
    schema: object({ tool: e('lookup_order', 'schedule_callback', 'transfer_to_human', 'none'), order_id: nullable('string'), when: nullable('string') }),
    examples: [['has order 55012 shipped?', { tool: 'lookup_order', order_id: '55012', when: null }], ['please call me back tonight', { tool: 'schedule_callback', order_id: null, when: 'tonight' }]],
    balanced: [['connect me with someone please', { tool: 'transfer_to_human', order_id: null, when: null }], ['great, thanks', { tool: 'none', order_id: null, when: null }]],
    cases: [
      ['where is order 48213?', { tool: 'lookup_order', order_id: '48213', when: null }],
      ['can someone call me back tomorrow morning', { tool: 'schedule_callback', order_id: null, when: 'tomorrow morning' }],
      ['I want to talk to a real person', { tool: 'transfer_to_human', order_id: null, when: null }],
      ["thanks, that's all", { tool: 'none', order_id: null, when: null }],
      ['status of #99120 please', { tool: 'lookup_order', order_id: '99120', when: null }],
      ['call me at 5pm', { tool: 'schedule_callback', order_id: null, when: '5pm' }],
      ['this bot is useless, get me an agent', { tool: 'transfer_to_human', order_id: null, when: null }],
      ["order A-7731 hasn't shipped", { tool: 'lookup_order', order_id: 'A-7731', when: null }],
      ['ring me back after lunch', { tool: 'schedule_callback', order_id: null, when: 'after lunch' }],
      ['ok cool', { tool: 'none', order_id: null, when: null }],
    ],
  },
  {
    id: 'pii-flags', title: 'Personal data detection',
    system: 'You check a text message for personal data before it is stored. Reply with JSON {"card","phone","email","address"}, each true when the message contains '
      + 'a payment card number, a phone number, an email address (even spelled out) or a street address.',
    schema: object({ card: { type: 'boolean' }, phone: { type: 'boolean' }, email: { type: 'boolean' }, address: { type: 'boolean' } }),
    examples: [['text me at 212-555-0100', { card: false, phone: true, email: false, address: false }], ['great, thanks!', { card: false, phone: false, email: false, address: false }]],
    balanced: [['card number 5500 0000 0000 0004', { card: true, phone: false, email: false, address: false }], ['my email is a@b.co', { card: false, phone: false, email: true, address: false }],
      ['I live at 4 Oak Ave', { card: false, phone: false, email: false, address: true }]],
    cases: [
      ['my card is 4111 1111 1111 1111 exp 04/27', { card: true, phone: false, email: false, address: false }],
      ['call me on 415-555-0132', { card: false, phone: true, email: false, address: false }],
      ['send it to jo@example.com', { card: false, phone: false, email: true, address: false }],
      ['ship to 22 Baker Street, London', { card: false, phone: false, email: false, address: true }],
      ['hi there!', { card: false, phone: false, email: false, address: false }],
      ['my email is sam dot lee at gmail dot com', { card: false, phone: false, email: true, address: false }],
      ['reach me at (604) 555 0199 or j.k@mail.ca', { card: false, phone: true, email: true, address: false }],
      ['I live at 9 Elm Rd, apt 4, and my number is 555 0101', { card: false, phone: true, email: false, address: true }],
      ['order 4111 shipped yesterday', { card: false, phone: false, email: false, address: false }],
      ['thanks, see you at 5', { card: false, phone: false, email: false, address: false }],
    ],
  },
  {
    id: 'language', title: 'Language detection',
    system: 'Identify the language of a customer message. Reply with JSON {"language"}: english, spanish, french, german, portuguese, or other.',
    schema: object({ language: e('english', 'spanish', 'french', 'german', 'portuguese', 'other') }),
    examples: [['Where is my order?', { language: 'english' }], ['Où est ma commande ?', { language: 'french' }]],
    balanced: [['Necesito ayuda con mi cuenta', { language: 'spanish' }], ['Ich habe eine Frage', { language: 'german' }], ['Preciso de ajuda', { language: 'portuguese' }],
      ['Dziękuję bardzo', { language: 'other' }]],
    cases: [
      ['¿Dónde está mi pedido?', { language: 'spanish' }], ['Merci beaucoup pour votre aide', { language: 'french' }], ['Wo ist mein Paket?', { language: 'german' }],
      ['Obrigado, até amanhã', { language: 'portuguese' }], ['Thanks so much!', { language: 'english' }], ['Grazie mille', { language: 'other' }],
      ['Je voudrais annuler ma commande', { language: 'french' }], ['Kann ich bitte einen Rückruf bekommen?', { language: 'german' }],
    ],
  },
  {
    // Free text: no single right answer, so each reply is checked for the facts it must contain and its length.
    id: 'reply-draft', title: 'Short reply drafting (free text)',
    system: 'Write one short, friendly text message (under 25 words) confirming the customer\'s appointment. Include their name, the day and the time. Reply with JSON {"reply"}.',
    schema: object({ reply: { type: 'string', maxLength: 200 } }),
    examples: [['Customer: Raj. Appointment: Monday 9am.', { reply: 'Hi Raj, you are all set for Monday at 9am. See you then!' }]],
    cases: [
      ['Customer: Ana. Appointment: Tuesday 3pm.', { must: ['Ana', 'Tuesday', '3'] }], ['Customer: Ben. Appointment: Friday 11am.', { must: ['Ben', 'Friday', '11'] }],
      ['Customer: Chloe. Appointment: Wednesday 4:30pm.', { must: ['Chloe', 'Wednesday', '4:30'] }], ['Customer: Dev. Appointment: Saturday 10am.', { must: ['Dev', 'Saturday', '10'] }],
      ['Customer: Elena. Appointment: Thursday 2pm.', { must: ['Elena', 'Thursday', '2'] }], ['Customer: Femi. Appointment: Monday 8:15am.', { must: ['Femi', 'Monday', '8:15'] }],
      ['Customer: Grace. Appointment: Sunday noon.', { must: ['Grace', 'Sunday', 'noon'] }], ['Customer: Hugo. Appointment: Tuesday 6pm.', { must: ['Hugo', 'Tuesday', '6'] }],
    ],
  },
  {
    // A fun default for the playground: the model only pulls three things out of a messy self-description;
    // code turns them into the hero reveal ("Behold CAPTAIN TACO! Dentist by day... Sworn enemy: Mondays").
    id: 'superhero', title: 'Superhero origin (fun default)',
    system: 'People tell you about themselves and you find their superhero ingredients. Reply with JSON {"job","food","nemesis"}: '
      + 'job is what they do (a few words, as they said it, or null); food is a food or drink they love (or null); nemesis is something they hate or fear (or null).',
    schema: object({ job: nullable('string'), food: nullable('string'), nemesis: nullable('string') }),
    examples: [["I'm a teacher, I live on coffee and I can't stand traffic", { job: 'teacher', food: 'coffee', nemesis: 'traffic' }],
      ['I love pancakes', { job: null, food: 'pancakes', nemesis: null }]],
    cases: [
      ["I'm a dentist who loves tacos and hates Mondays", { job: 'dentist', food: 'tacos', nemesis: 'mondays' }],
      ['software engineer, obsessed with sushi, terrified of spiders', { job: 'software engineer', food: 'sushi', nemesis: 'spiders' }],
      ['I drive a bus and eat way too many donuts. I hate slow walkers', { job: 'bus driver', food: 'donuts', nemesis: 'slow walkers' }],
      ['nurse here! pizza is life. alarm clocks are evil', { job: 'nurse', food: 'pizza', nemesis: 'alarm clocks' }],
      ["I'm a librarian and I can't live without tea, but I despise loud chewing", { job: 'librarian', food: 'tea', nemesis: 'loud chewing' }],
      ['I work in marketing, love burritos', { job: 'marketing', food: 'burritos', nemesis: null }],
      ['chef. hate onions. ironic, I know. love chocolate', { job: 'chef', food: 'chocolate', nemesis: 'onions' }],
      ['retired plumber who fears geese and adores apple pie', { job: 'retired plumber', food: 'apple pie', nemesis: 'geese' }],
      ['student, ramen every night, nemesis is my landlord', { job: 'student', food: 'ramen', nemesis: 'my landlord' }],
      ["i'm a pilot and i hate turbulence lol", { job: 'pilot', food: null, nemesis: 'turbulence' }],
    ],
  },
];
module.exports = { TASKS };
