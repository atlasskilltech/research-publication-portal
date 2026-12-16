/**
 * Copy for the AIDC 2027 landing page (/aidc), taken from the Figma design.
 * Multi-line strings are arrays: each item is one line of the desktop design,
 * so large screens break lines exactly where the design does; small screens
 * let the text wrap naturally.
 */

export const REGISTER_HREF = "/aidc/register";

/** The full paper template (Google Doc); every "Download Full Paper Template" button opens it in a new tab. */
export const TEMPLATE_URL =
  "https://docs.google.com/document/d/1_UvNMb11tIajdOwGgW1jJvGspdH0onVhAxmyHyygMNg/edit?tab=t.0#heading=h.ejfie75ymt2c";

export const NAV = [
  { label: "The Conference Theme", href: "#theme" },
  { label: "All Subtracts", href: "#tracks" },
  { label: "Timelines", href: "#timeline" },
];

export const HERO_IMAGES = [
  { src: "/aidc/hero-1.webp", alt: "A speaker presenting to an audience at a previous ATLAS International Design Conference" },
  { src: "/aidc/hero-2.webp", alt: "A speaker addressing participants at AIDC" },
  { src: "/aidc/hero-3.webp", alt: "A participant asking a question during an AIDC session" },
  { src: "/aidc/hero-4.webp", alt: "Guests and faculty at an AIDC felicitation" },
];

export const KEY_DATES = [
  { label: "Conference dates", value: "27th March, 2027" },
  { label: "Full Paper Submission Deadline", value: "31st January, 2027" },
  { label: "Venue & participation mode", value: "Virtual Conference" },
];

export const VALUE = {
  eyebrow: "01 / The Value of Design",
  title: ["What do we value", "when we design?"],
  lead: ["Design has always been known to create", "‘value’—but what we understand and perceive", "as ‘value’ is constantly being redefined."],
  body: [
    "For more than a century, design  has been associated with creating",
    "products, experiences, communications and environments that are",
    "functional, desirable and commercially successful. Over time, the",
    "scope of design has expanded to include social impact, cultural",
    "identity,  environmental responsibility, technological innovation,",
    "inclusion, wellbeing and  systemic transformations.",
  ],
};

export const ABOUT = {
  eyebrow: "02 / About AIDC",
  body: [
    "The ATLAS International Design Conference (AIDC) is a",
    "distinguished global platform that celebrates the",
    "transformative power of design across disciplines, industries,",
    "and communities. Bringing together a diverse group of",
    "international speakers, including thought leaders, educators,",
    "practitioners, and researchers, the conference provides a",
    "unique opportunity to explore innovative ideas and cutting-",
    "edge practices shaping the future of design.",
  ],
  lead: [
    "The conference offers a rich and",
    "varied program featuring keynote",
    "speeches, panel discussions, and",
    "interactive workshops designed to",
    "inspire and educate participants.",
  ],
  more: [
    "Renowned global experts will share their insights on emerging",
    "trends, challenges, and opportunities within the design",
    "landscape. Participants will gain invaluable knowledge and",
    "actionable strategies through these sessions, ensuring they",
    "leave equipped with tools to address real-world challenges",
    "creatively and effectively.",
  ],
};

export const THEME = {
  eyebrow: "03 / The Conference Theme",
  title: ["Reframing what", "design makes", "possible."],
  lead: [
    "The conference invites researchers, educators,",
    "practitioners, students and  interdisciplinary",
    "thinkers to explore how design creates,",
    "changes, communicates, distributes and",
    "challenges different forms of value.",
  ],
  body: [
    "The conference aims to introspect and explore the ever-",
    "changing perception of  value, not to restrict value merely in",
    "economic or strictly tangible forms. The  conference aims to",
    "broaden the horizon of ‘value’ beyond the obvious, to touch",
    "upon the territories not touched upon in greater depth.",
  ],
};

/** Sub-themes. Only Human Value has detailed copy so far; the rest show their title. */
export const TRACKS = [
  {
    no: "01",
    title: "Human Value",
    sub: ["Designing for People, Experience", "and Wellbeing"],
    areas: [
      "Human-centred design",
      "User experience",
      "Behaviour and psychology",
      "Emotional design",
      "Accessibility and inclusive design",
      "Wellbeing",
      "Dignity and agency",
      "Everyday experiences",
      "Ageing and design",
      "Healthcare and wellbeing",
      "Learning experiences",
      "Human–technology relationships",
      "Participatory and co-design",
    ],
    questions: [
      "What makes a designed experience valuable to people?",
      "How can design create dignity, agency or wellbeing?",
      "Whose needs are represented in design?",
      "How can value be understood beyond usability?",
      "How are human experiences changing through technology?",
    ],
  },
  { no: "02", title: "Social Value", sub: ["Designing Communities,", "Participation and Change"] },
  { no: "03", title: "Cultural Value", sub: ["Designing Identity, Memory and", "Meaning"] },
  { no: "04", title: "Environmental Value", sub: ["Designing for Planetary and", "Ecological Futures"] },
  { no: "05", title: "Economic Value", sub: ["Designing Enterprise, Innovation", "and Livelihoods"] },
  { no: "06", title: "Technological Value", sub: ["Designing with Emerging", "Technologies"] },
  { no: "07", title: "Knowledge Value", sub: ["Design Research, Education and", "New Ways of Knowing"] },
  { no: "08", title: "Future Value", sub: ["Designing Possibilities, Uncertainty", "and Futures"] },
];

export const SUBMISSION = {
  eyebrow: "05 / Submission Format",
  title: ["Submission", "Format"],
  categories: [
    {
      label: "Category 1",
      title: "Full Research Papers",
      items: [
        ["Original paper", "Full length original research paper."],
        ["Case Studies", "For industry, community and institutional projects."],
        ["Practice-Based Research", "For designers whose practice itself generates knowledge."],
      ],
    },
    {
      label: "Category 2",
      title: "Short Papers",
      items: [["Pictorial / Visual Papers", "Particularly relevant for design disciplines."]],
    },
  ],
};

export const TIMELINE = [
  ["Full Paper Submission Deadline", "31 - JAN - 2027"],
  ["Final Decision Notification", "21 - FEB - 2027"],
  ["Registration Starts", "22 - FEB - 2027"],
  ["Registration Ends", "7 - MAR - 2027"],
  ["Conference Schedule Announcement", "15 - MAR - 2027"],
  ["Conference Dates", "27 - MAR - 2027"],
];

export const FEES = [
  ["Students / PhD Scholars", "₹2,000 + 18% GST", "$100 (All inclusive)"],
  ["Academicians", "₹3,500 + 18% GST", "$200 (All inclusive)"],
  ["Industry Professionals", "₹5,000 + 18% GST", "$250 (All inclusive)"],
];

export const CHIEF_PATRON = { name: "Dr Indu Shahani", role: "President, ATLAS SkillTech University" };

/** Two columns, top to bottom; each role is split where the design breaks it. */
export const PATRONS = [
  [
    { name: "Mr. Siddharth Shahani", role: ["Executive President, ATLAS SkillTech", "University"] },
    { name: "Prof. (Dr.) Rajan Welukar", role: ["Vice Chancellor, ATLAS SkillTech University"] },
    { name: "Dr. Parag Amin", role: ["Professor and Registrar, ATLAS SkillTech", "University"] },
  ],
  [
    { name: "Prof. Meena Krishna", role: ["Pro-Vice Chancellor, ATLAS SkillTech", "University"] },
    { name: "Prof. Heena Thakkar", role: ["Pro-Vice Chancellor, ATLAS SkillTech", "University"] },
    { name: "Prof. (Dr.) Varsha Agrawal", role: ["Director - Centre of Research, ATLAS", "SkillTech University"] },
  ],
];

export const CHAIR = { name: "Prof. Anando Dutta", role: "Dean, ISDI - Atlas SkillTech University" };

const ISDI = "ISDI - ATLAS SkillTech University";
/** Three columns, top to bottom, as laid out in the design. */
export const TEAM = [
  ["Prof. (Dr.) Kingshuk Mukherjee", "Dr. Peeyush Gupta", "Dr. Sanjay Venigalla", "Dr. Nabajit Deka", "Divya Vijaychandran", "Elizabeth Jerome"],
  ["Kunica Khosla", "Abhrojit Boral", "Ishi Srivastava", "Nishith Mehta", "Megha Kapoor", "Jai Ranjit"],
  ["Akhil Sain", "Neelabh"],
].map((col) => col.map((name) => ({ name, role: ISDI })));

export const TAGLINE = {
  left: ["Design is not only about", "creating things."],
  right: ["Design creates conditions,", "relationships, meanings,", "behaviours, possibilities and", "futures."],
};

export const FOOTER_LINKS = [
  [
    { label: "Conference", href: "#top", accent: true },
    { label: "Conference Theme", href: "#theme" },
    { label: "Conference Timeline", href: "#timeline" },
    { label: "Patron & Organising Team", href: "#patrons" },
  ],
  [
    { label: "Call for papers", href: "#submission" },
    { label: "Conference updates", href: "#about" },
    { label: "Submission Format", href: "#submission" },
  ],
];

export const ENQUIRIES = "Prof. Dr. Kingshuk Mukherjee - +91 96806 92353  |  Dr. Peeyush Gupta - +91 70819 17903";
