// Real Singapore caregiver / mental-health support resources.
// Surfaced when the butler's disposition is `needs_support`.

export type SupportResource = {
  id: string;
  name: string;
  what: string;
  contact: string;
  url?: string;
  best_for?: string;
};

export const SUPPORT_RESOURCES: SupportResource[] = [
  {
    id: "CAL",
    name: "Caregivers Alliance Limited",
    what: "Free training programmes, peer support groups, and one-to-one coaching for caregivers — especially of those with dementia or mental health conditions.",
    contact: "6460 4400",
    url: "https://www.cal.org.sg",
    best_for: "Long-term caregiver skills, peer connection, dementia or mental-health context",
  },
  {
    id: "AIC_HOTLINE",
    name: "AIC Caregiver Hotline",
    what: "Multilingual care navigation help over the phone — schemes, services, what to do next. Run by the Agency for Integrated Care.",
    contact: "1800-650-6060",
    url: "https://www.aic.sg",
    best_for: "Practical questions about schemes, applications, finding a service",
  },
  {
    id: "SOS",
    name: "Samaritans of Singapore (SOS)",
    what: "24-hour confidential mental health and crisis support. Call any time — including for caregivers feeling overwhelmed, hopeless, or alone.",
    contact: "1-767 (24-hour)",
    url: "https://www.sos.org.sg",
    best_for: "Severe emotional distress, isolation, crisis moments — day or night",
  },
];
