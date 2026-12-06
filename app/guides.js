// Starter coding guides she keeps in her Docs. Written for someone with ideas but no coding background.
export const GUIDES = [
{ id: 'guide-idea-to-project', name: 'Guide - Turning an idea into a project.md', text: `# Turning an idea into a project

## 1. Say it in one sentence
"I want a ___ that ___ for ___." Example: "I want a page that shows which of my games I haven't finished yet."

## 2. List what someone does with it (3 to 7 bullets)
Write what the person clicks, types, or sees. Leave out how it works inside. Example:
- I add a game with its name and system.
- I mark it finished.
- I see a list of unfinished games, newest first.

## 3. Pick the smallest first version
Cut everything that isn't needed to try the idea. One page, one list, no accounts, no cloud. You can add features later.

## 4. Choose the tool that fits
- Something you open and click: a web page (HTML + CSS + JavaScript). Runs in any browser, no install.
- Something that crunches files, renames things, or automates the PC: a Python script or a PowerShell script.
- Something with lights, buttons, sensors: Arduino or Raspberry Pi.
- A phone app: start as a web page that works on the phone. Make it a real app later.

## 5. Build in tiny steps
Make one small part work, run it, then add the next. After every step, run it again. If something breaks, you know it was the last change.

## 6. Keep notes
Write down what each file does and anything you had to install. Future you will thank you.

## Questions to ask before starting
- Who uses it and on what device?
- Does it need to remember things after closing? (If yes: where does the data live?)
- Does it need the internet?
- What's the one thing it must do on day one?
` },
{ id: 'guide-python', name: 'Guide - Python basics.md', text: `# Python basics

Python is a beginner-friendly language for scripts: renaming files, crunching numbers, automating chores, talking to the internet.

## Installing (Windows)
Get it from python.org/downloads. During install, tick "Add python.exe to PATH". Check it works by opening PowerShell and typing: py --version

## Running a script
Save code in a file ending in .py, then run: py myscript.py

## The building blocks
\`\`\`python
name = "Zach"                 # a variable holds a value
games = ["Zelda", "Halo"]     # a list holds many values
scores = {"Zelda": 10}        # a dictionary maps names to values

print("Hi", name)             # show something

if len(games) > 1:            # make a decision
    print("Lots of games")
else:
    print("Just one")

for g in games:               # repeat for each item
    print(g)

def double(x):                # a function: reusable steps
    return x * 2

print(double(21))             # 42
\`\`\`
Indentation (the spaces at the start of a line) matters in Python. Use 4 spaces.

## Working with files
\`\`\`python
from pathlib import Path
folder = Path.home() / "Downloads"
for f in folder.iterdir():
    if f.suffix == ".zip":
        print(f.name, f.stat().st_size // 1_000_000, "MB")
\`\`\`

## Installing extra tools (packages)
py -m pip install requests
Then in code: import requests

## Reading errors
Read the LAST line first: it says what went wrong (NameError, TypeError, FileNotFoundError...). The lines above it show where, with a line number.
- NameError: a name is misspelled or used before it was set.
- IndentationError: spaces at the start of a line are off.
- ModuleNotFoundError: a package isn't installed (pip install it).
- FileNotFoundError: the path is wrong; print it to check.
` },
{ id: 'guide-web-page', name: 'Guide - Making a web page (HTML, CSS, JavaScript).md', text: `# Making a web page

A web page is three parts in one file or several:
- HTML: what's on the page (headings, buttons, lists).
- CSS: how it looks (colors, sizes, layout).
- JavaScript: what it does (react to clicks, remember things, fetch data).

## A complete starter page
Save as index.html and double-click it to open in Chrome.
\`\`\`html
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>My Backlog</title>
  <style>
    body { font-family: sans-serif; background: #111; color: #eee; max-width: 500px; margin: 40px auto; padding: 0 16px; }
    button { background: hotpink; color: white; border: none; padding: 8px 14px; border-radius: 8px; }
    li.done { text-decoration: line-through; opacity: .5; }
  </style>
</head>
<body>
  <h1>My Backlog</h1>
  <input id="game" placeholder="Game name"> <button id="add">Add</button>
  <ul id="list"></ul>
  <script>
    const games = JSON.parse(localStorage.getItem('games') || '[]');
    function show() {
      const ul = document.getElementById('list'); ul.innerHTML = '';
      games.forEach((g, i) => {
        const li = document.createElement('li');
        li.textContent = g.name; if (g.done) li.className = 'done';
        li.onclick = () => { g.done = !g.done; save(); };
        ul.appendChild(li);
      });
    }
    function save() { localStorage.setItem('games', JSON.stringify(games)); show(); }
    document.getElementById('add').onclick = () => {
      const name = document.getElementById('game').value.trim();
      if (name) { games.push({ name, done: false }); save(); }
    };
    show();
  </script>
</body>
</html>
\`\`\`
localStorage keeps the list in that browser even after closing it.

## Finding problems
In Chrome press F12 and open the Console tab. Red text is an error with the file and line number.

## Next steps
- Make it look good on a phone: the meta viewport line plus max-width does most of it.
- Put it online for free: GitHub Pages or Netlify.
` },
{ id: 'guide-javascript', name: 'Guide - JavaScript basics.md', text: `# JavaScript basics

JavaScript runs in every web browser, and with Node.js it also runs scripts on the PC. Her workbench can run .js files directly.

\`\`\`javascript
let count = 0;                       // a value that can change
const name = "Zach";                 // a value that won't change
const games = ["Zelda", "Halo"];     // an array (list)
const player = { name, level: 7 };   // an object (named values)

console.log("Hi " + name);           // print something

if (player.level > 5) console.log("Pro");

for (const g of games) console.log(g);

function double(x) { return x * 2; }
const triple = x => x * 3;           // shorter function style

console.log(double(4), triple(4));   // 8 12
\`\`\`

## Talking to the internet
\`\`\`javascript
const r = await fetch("https://api.github.com/repos/microsoft/vscode");
const data = await r.json();
console.log(data.stargazers_count);
\`\`\`
(await only works inside an async function, or at the top of a .mjs file.)

## Files on the PC (Node.js)
\`\`\`javascript
const fs = require("fs");
fs.writeFileSync("note.txt", "hello");
console.log(fs.readFileSync("note.txt", "utf8"));
\`\`\`

## Common errors
- ReferenceError: x is not defined. Misspelled or never declared.
- TypeError: Cannot read properties of undefined. Something you expected to exist is missing; console.log it.
- SyntaxError: a bracket, quote, or comma is missing. The line number points near it.
` },
{ id: 'guide-debugging', name: 'Guide - Fixing broken code.md', text: `# Fixing broken code

1. Read the error message, bottom line first. Note the file and line number.
2. Reproduce it: run it again the same way. Does it break every time?
3. Shrink it: comment out or remove parts until the error goes away. The last thing removed is the suspect.
4. Print things: add print() in Python or console.log() in JavaScript right before the line that breaks, to see what values really are.
5. Check the usual suspects: spelling and capital letters, missing quotes or brackets, wrong file path, a package not installed, using a value before it's set.
6. Change one thing at a time and re-run after each change.
7. When asking for help, include: what you expected, what happened, the full error text, and the smallest code that shows it.

## Windows scripting quick notes
- PowerShell scripts end in .ps1. Batch files end in .bat.
- Paths with spaces need quotes: "C:\\Users\\zachw\\My Folder".
- If a script needs admin rights, it will say "Access denied". Ask before running anything as admin.
` },
];
