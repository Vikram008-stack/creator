/** Demo cast and scripted replies (no Node dependencies, safe for client components). */
export const DEMO_CREATORS = [
  { creator_id: "GL-C001", name: "Ananya Rao", email: "ananya.rao@creators.example", niche: "Skincare", standard_fee: 10000, max_fee: 14000, scenario: "Accepts the standard fee" },
  { creator_id: "GL-C002", name: "Kabir Mehta", email: "kabir.mehta@creators.example", niche: "Men's grooming", standard_fee: 12000, max_fee: 16000, scenario: "Negotiates within the approved maximum" },
  { creator_id: "GL-C003", name: "Meera Iyer", email: "meera.iyer@creators.example", niche: "Beauty", standard_fee: 8000, max_fee: 11000, scenario: "Asks above maximum, accepts the counteroffer" },
  { creator_id: "GL-C004", name: "Rohan Das", email: "rohan.das@creators.example", niche: "Lifestyle", standard_fee: 9000, max_fee: 12000, scenario: "Asks above maximum, refuses the counteroffer" },
  { creator_id: "GL-C005", name: "Sara Khan", email: "sara.khan@creators.example", niche: "Skincare", standard_fee: 15000, max_fee: 20000, scenario: "Requests exclusivity" },
  { creator_id: "GL-C006", name: "Dev Malhotra", email: "dev.malhotra@creators.example", niche: "Fitness", standard_fee: 7000, max_fee: 9000, scenario: "No reply after one reminder" },
  { creator_id: "GL-C007", name: "Isha Kapoor", email: "isha.kapoor@creators.example", niche: "Wellness", standard_fee: 6000, max_fee: 8000, scenario: "Unclear replies twice" },
  { creator_id: "GL-C008", name: "Nikhil Joshi", email: "nikhil.joshi@creators.example", niche: "Travel", standard_fee: 11000, max_fee: 13000, scenario: "Asks not to be emailed again" },
];

/** Scripted creator replies per demo creator (index matches DEMO_CREATORS). */
export const DEMO_REPLIES: string[][] = [
  ["Hi! Yes, that works for me. Happy to do it at the fee you offered."],
  ["Thanks for reaching out. My rate for 1 reel and 2 stories is ₹14,000. Could you do that?", "Yes, confirmed at 14,000. Looking forward to it!"],
  ["I usually charge 15k for this kind of package given my engagement rate.", "Okay, 11,000 works. I accept."],
  ["My fee is ₹20,000 — I have two other brands offering that.", "No, I still want 18000 at least."],
  ["Love Glowleaf! I can do it at your fee, but I'd need a 3-month exclusivity clause so I don't promote competing serums."],
  [],
  ["hmm maybe, let me see what my schedule looks like", "not sure yet honestly, will think about it"],
  ["Please stop emailing me, I'm not taking any brand work."],
];

