'use strict';
// Chat with the bot from your terminal, as if you were a reporter on WhatsApp.
// Start the server first, then run:  node scripts/simulate-whatsapp.js http://localhost/webhook/whatsapp
const readline = require('readline');

const url = process.argv[2] || 'http://localhost:3000/webhook/whatsapp';
const phone = process.argv[3] || '23200000000';
let counter = 0;

async function send(text) {
  const body = {
    entry: [{ changes: [{ value: { messages: [{ id: `sim-${Date.now()}-${counter++}`, from: phone, type: 'text', text: { body: text } }] } }] }]
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-simulator': '1' },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`Server answered ${res.status}`);
  return (await res.json()).replies || [];
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
console.log(`Pretend WhatsApp chat as ${phone}. Type a message and press Enter. Press Ctrl+C to quit.\n`);
rl.setPrompt('you> ');
rl.prompt();
// Handle one line at a time, in order, even if several lines are pasted at once.
let queue = Promise.resolve();
rl.on('line', line => {
  queue = queue.then(async () => {
    try {
      for (const reply of await send(line)) console.log(`\nExamWatch:\n${reply}\n`);
    } catch (err) {
      console.log(`\nCould not reach the server: ${err.message}\n`);
    }
    rl.prompt();
  });
});
