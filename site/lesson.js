/* Everything the lesson says. Plain words first, numbers second.
   r = { p: settings, peak: volts at the clipping stage, gain(f): boost at a pitch, n(): round a number } */
const DIODE_KINDS = {
  si: ["Silicon", "The stock choice. Each one opens at about half a volt, so the wave is squashed early and evenly. Smooth and compressed."],
  ge: ["Germanium", "An older material that opens sooner, so the wave is squashed even smaller. Softer and fuzzier, and quieter."],
  led: ["LEDs", "Yes, the same lights you see on the front of a pedal. They need about three times the push before they open, so more of your picking gets through. Louder and more open."],
  uneven: ["Uneven", "Two silicon diodes in a row one way, one the other way. The top of the wave gets more room than the bottom. That lopsided shape adds a hint of the note an octave up."],
  none: ["None", "Nothing squashes the wave until the battery runs out of room at about 3 volts. Loud, with a harder edge."],
};

const ohms = (v) => (v >= 1e6 ? +(v / 1e6).toPrecision(3) + "M" : v >= 1e3 ? +(v / 1e3).toPrecision(3) + "k" : Math.round(v) + " ohms");
const farads = (v) => (v >= 1e-6 ? +(v * 1e6).toPrecision(2) + " µF" : v >= 1e-9 ? +(v * 1e9).toPrecision(2) + " nF" : +(v * 1e12).toPrecision(2) + " pF");
const times = (v) => (v < 10 ? (+v.toFixed(1)).toString() : Math.round(v).toString());
const hertz = (f) => (f >= 1000 ? Math.round(f / 100) * 100 : Math.round(f / (f >= 100 ? 10 : 1)) * (f >= 100 ? 10 : 1)).toLocaleString("en-US") + " Hz";
const corner = (r, c) => 1 / (2 * Math.PI * r * c);

const CONTROLS = {
  input: { label: "How hard you pick", min: 0.05, max: 1, low: "Gentle", high: "Hard", show: (v) => v.toFixed(2) + " V" },
  rf: { label: "Drive resistor", min: 51e3, max: 551e3, low: "Less boost", high: "More boost", show: ohms },
  rg: { label: "Ground resistor", min: 1e3, max: 47e3, log: true, low: "More boost", high: "Less boost", show: ohms },
  cg: { label: "Bass capacitor", min: 10e-9, max: 1e-6, log: true, low: "Tight", high: "Full", show: farads, off: "Swap for plain wire" },
  diodes: { label: "Clipping diodes", choices: true },
  cf: { label: "Smoothing capacitor", min: 10e-12, max: 2e-9, log: true, low: "Crisp", high: "Smooth", show: farads, off: "Leave it out" },
  tone: { label: "Tone knob", min: 0, max: 1, low: "Dark", high: "Bright", show: (v) => Math.round(v * 10) + " / 10", off: "Leave it out" },
};

const LESSON = [
  {
    id: "signal", nav: "Signal", part: "signal", title: "Your guitar makes electricity", has: {},
    lead: "Every pedal starts here. A vibrating string moves near your pickup's magnet, and that creates a tiny voltage that wobbles in step with the string.",
    after: [
      ["How to read the wave", "The wave on the screen is that voltage over time. <b>Taller</b> means louder. <b>Closer together</b> means higher in pitch. The <b>shape</b> is the tone. Pedals like this one work by changing the shape."],
      ["What voltage means", "Think of water in a hose. <b>Voltage</b> is the pressure pushing the water, and <b>current</b> is how much water flows. A guitar only pushes with about a third of a volt. A AA battery pushes with 1.5."],
    ],
    control: "input",
    now: (r) => `The loudest hits reach <b>${r.p.input.toFixed(2)} volts</b>. Pick harder and the wave gets taller, but its shape stays the same.`,
    deep: "The circuit so far is just a wire, so what comes out is exactly what went in. The volume is evened out for you, so use the wave to see the change here.",
  },
  {
    id: "boost", nav: "Boost", part: "opamp", title: "Make it bigger", has: { amp: true }, set: { rf: 51e3 },
    lead: "A guitar signal is too small to do much with. So the first real part is an <b>op amp</b>: a chip that takes a small signal and puts out a bigger copy, using power from the battery.",
    guess: { q: "We're about to make the wave about 12 times taller. What will change most?", a: [
      ["It gets much louder", true, "Right. A taller wave is a louder sound."],
      ["The notes go higher", false, "Not this time. Pitch is how close together the waves are, and we're only making them taller. It gets much louder."],
      ["Nothing you'd notice", false, "It's a big change, actually. A taller wave is a louder sound."]] },
    add: "Add the op amp",
    after: [
      ["What an op amp does", "It has two inputs and one simple goal: <b>push the output wherever it needs to go so both inputs match</b>. Your guitar goes into one input. The other one watches the output."],
      ["What the two resistors do", "A <b>resistor</b> is a narrow section of pipe: it limits how much can flow. These two split the output, so the op amp only sees a small slice of it. If it sees one twelfth, it has to push the output 12 times higher to make its inputs match. <b>That's where the boost comes from.</b>"],
    ],
    control: "rf",
    now: (r) => {
      const g = 1 + r.p.rf / r.p.rg, want = g * r.p.input;
      return `The boost is <b>${times(g)} times</b>. Your loudest hits are trying to reach ${times(want)} V. ` + (want > 3.2 && want < 6
        ? `The battery only leaves room for about <b>3 V</b> each way, so just the very tops of those hits get trimmed. Mostly, this is still clean.` : want > 3.2
        ? `But the battery only leaves room for about <b>3 V</b> each way, so the tops get chopped flat. That chopping is <b>distortion</b>.`
        : `That fits in the 3 V the battery allows, so the wave keeps its shape and stays clean.`);
    },
    try: "Turn the drive up slowly and watch the tops of the wave go flat.",
    deep: "Boost = 1 + drive resistor ÷ ground resistor. With 51k and 4.7k, that's 1 + 51 ÷ 4.7 = about 12. On a real pedal, the Drive knob <i>is</i> this resistor. The signal sits halfway up the 9 V battery, at 4.5 V, and the op amp can't quite reach either end. That leaves about 3 V up and 3 V down.",
  },
  {
    id: "bass", nav: "Bass", part: "cg", title: "Keep the low strings tight", has: { amp: true, cg: true }, set: { rf: 301e3 },
    lead: "With the drive up, the low strings turn to mud. They carry the most energy, so they hit the limit first and smear over everything else. A <b>capacitor</b> fixes that by giving low notes less boost.",
    guess: { q: "If the low strings get less boost than the high ones, how will the distortion feel?", a: [
      ["Tighter and clearer", true, "Right. With less bass slamming into the limit, each note has more space."],
      ["Deeper and boomier", false, "The opposite. Less boost on the lows means less bass in the distortion, so it gets tighter."],
      ["The same, but quieter", false, "The volume is only part of it. The main change is that the lows stop smearing, so it sounds tighter."]] },
    add: "Add the capacitor",
    after: [
      ["What a capacitor does", "Picture a stretchy rubber sheet across the inside of a pipe. Water can't flow through it, but a quick push on one side moves the water on the other. <b>Fast wiggles get across easily. Slow ones mostly don't.</b> In sound, fast means high notes and slow means low notes."],
      ["Why it goes here", "The boost depends on signal flowing through the ground resistor. The capacitor now sits in that path, so low notes struggle to get through and <b>miss out on most of the boost</b>. They aren't removed. They just stay closer to their original size."],
    ],
    control: "cg",
    now: (r) => r.p.cg ? `The open low E string gets boosted <b>${times(r.gain(82))} times</b>, and the open high E gets <b>${times(r.gain(330))} times</b>. ` + (r.p.cg > 150e-9
        ? "Plenty of low end is getting through to be distorted, so it sounds thick and woolly." : r.p.cg < 25e-9
        ? "Almost no low end is being distorted, so it sounds thin and nasal." : "This is the famous Tube Screamer balance: firm lows and pushed mids.") : "",
    try: "Switch to the chords, then drag from Tight to Full. A bigger capacitor is a looser rubber sheet.",
    deep: "The boost starts falling away below a pitch set by both parts: 1 ÷ (2π × resistor × capacitor). With 4.7k and 47 nF, that's about 720 Hz. It's a gentle slope, not a wall. This is a big part of why this style of pedal is known for its midrange “hump.”",
    curve: true,
  },
  {
    id: "clip", nav: "Clip", part: "diodes", title: "Shape the distortion", has: { amp: true, cg: true, diodes: true },
    lead: "Right now the distortion comes from running out of battery, which is loud and hard-edged. <b>Diodes</b> let us choose exactly where the wave gets squashed, and how.",
    guess: { q: "Diodes will squash the wave at about half a volt instead of 3 volts. What do you expect?", a: [
      ["More distorted, but quieter", true, "Right. Much more of the wave gets squashed, and the result is much smaller."],
      ["Cleaner", false, "It's the reverse. A lower ceiling means more of the wave gets squashed, so there's more distortion. It's quieter too."],
      ["Louder", false, "A lower ceiling makes the wave smaller, so it's actually quieter. It's also more distorted."]] },
    add: "Add the diodes",
    after: [
      ["What a diode does", "It's a one-way door with a spring on it. Push lightly and it stays shut. <b>Push past a certain point and it swings open.</b> We use two, facing opposite ways, because the wave pushes in both directions."],
      ["Why that makes distortion", "When a door opens, it gives the signal a shortcut around the drive resistor, and the boost collapses. The quiet parts of the wave get the full boost, and the loud parts get squashed. Because the doors open gradually, the corners come out <b>rounded</b> instead of chopped. That's why players call it <b>soft clipping</b>."],
      ["Why a squashed wave sounds crunchy", "Bending the shape of a wave adds new, higher notes on top of the one you played, called <b>harmonics</b>. Your ear hears them as grit, crunch and sustain."],
    ],
    control: "diodes",
    now: (r) => `${DIODE_KINDS[r.p.diodes][1]} In this bit of the riff, the wave tops out at about <b>${r.peak.toFixed(1)} V</b>.`,
    try: "Try all five. They're matched in volume here, so turn on Real volume to hear how different they really are.",
    deep: "The wave can end up a bit taller than the diode's own opening voltage, because in this circuit your clean signal is always added on top. That's one reason these pedals still respond to how hard you pick.",
  },
  {
    id: "smooth", nav: "Smooth", part: "cf", title: "Take off the fizz", has: { amp: true, cg: true, diodes: true, cf: true },
    lead: "Distortion adds a lot of very high sound, and some of it is just fizz. A second, much smaller capacitor rounds that off. It's the same part as before, used for the opposite job.",
    guess: { q: "This capacitor sits beside the drive resistor, where fast wiggles can slip around it. What gets less boost now?", a: [
      ["The very highest sounds", true, "Right. The fastest wiggles take the shortcut and miss the boost."],
      ["The low strings", false, "That was the last capacitor. This one is in a different spot, so it lets the fastest, highest sounds skip the boost."],
      ["Everything equally", false, "Capacitors always treat fast and slow differently. Here, the highest sounds skip the boost."]] },
    add: "Add the small capacitor",
    after: [
      ["Same part, different place", "A capacitor always lets fast wiggles through. <b>What matters is where they go.</b> The bass capacitor helps high notes get boosted. This one gives them a way around the drive resistor, so they skip the boost."],
      ["Why it's so small", "It's about a thousand times smaller than the bass capacitor, so only the very top end fits through. You may barely hear the stock value. <b>Designers often add it to keep the circuit stable</b>, as much as for tone."],
    ],
    control: "cf",
    now: (r) => r.p.cf ? `The boost starts fading above about <b>${hertz(corner(r.p.rf, r.p.cf))}</b>. ` + (corner(r.p.rf, r.p.cf) < 2500
        ? "That's low enough to dull your pick attack, so it sounds smooth and dark." : corner(r.p.rf, r.p.cf) > 9000
        ? "That's higher than most guitar speakers can play, so the change is subtle." : "That trims the fizz and keeps most of the bite.") : "",
    try: "Drag all the way to Smooth to hear what it does, then back to about 50 pF.",
    deep: "The fade starts at 1 ÷ (2π × drive resistor × this capacitor). The drive resistor is in there, so turning up the drive also makes the pedal a little darker.",
    curve: true,
  },
  {
    id: "tone", nav: "Tone", part: "tone", title: "Finish with a tone knob", has: { amp: true, cg: true, diodes: true, cf: true, tone: true },
    lead: "One job left. Everything so far happened <b>before or during</b> the distortion. The tone knob comes <b>after</b> it, so it shapes the grit we just made.",
    guess: { q: "This last section turns down the highs after the distortion. What will you hear?", a: [
      ["Warmer, less buzzy", true, "Right. The new harmonics are mostly high up, so this takes the edge off."],
      ["Less distorted", false, "The wave has already been squashed, and this can't undo it. It does turn down the buzzy part, so it sounds warmer."],
      ["More bass than before", false, "It doesn't add any bass. It turns the highs down, which makes everything sound warmer."]] },
    add: "Add the tone section",
    after: [
      ["What's in it", "A fixed filter that rolls off the highs, and a knob that puts some back. A filter is just a resistor and a capacitor working together, so <b>you already know both parts</b>."],
      ["Why the order matters", "Cut the bass <i>before</i> distortion and you change <b>what gets distorted</b>. Cut the highs <i>after</i> and you change <b>how the distortion sounds</b>. Same kind of part, very different result. It's the same reason the order of pedals on your board matters."],
    ],
    control: "tone",
    now: (r) => r.p.tone == null ? "" : r.p.tone > 0.7 ? "Bright. The knob is putting back much of what the filter took away." : r.p.tone < 0.3 ? "Dark. The filter is winning, and the knob is taking out even more." : "In the middle: warm, with enough edge to cut through a band.",
    try: "Compare With and Without. This is the biggest change since the diodes.",
    deep: "The fixed filter is a 1k resistor and a 0.22 µF capacitor, which starts turning down sounds above about 720 Hz. That's the same pitch where the bass capacitor starts holding back the lows. Between them, what's left is the middle.",
  },
  {
    id: "design", nav: "Design", part: null, title: "Now design your own", free: true, has: { amp: true, cg: true, diodes: true, cf: true, tone: true },
    lead: "That's a complete overdrive, and you know what every part does. Change anything you like, take parts out, or start from a recipe. Compare it with stock at any time.",
  },
];

const RECIPES = [
  ["Stock", "The classic values", {}],
  ["Edge of breakup", "Low boost and LEDs, so it only breaks up when you dig in", { rf: 51e3, rg: 10e3, diodes: "led", tone: 0.6 }],
  ["Fat", "A bigger bass capacitor lets the lows distort too", { cg: 220e-9, tone: 0.55 }],
  ["Tight and bright", "Less bass going in, more treble coming out", { cg: 22e-9, tone: 0.85 }],
  ["Nearly a fuzz", "Full drive, full bass and germanium diodes", { rf: 551e3, cg: 1e-6, diodes: "ge", tone: 0.7 }],
];
