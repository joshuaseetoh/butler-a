// Singapore caregiver-relevant schemes knowledge base.
// V0 set: 10 schemes that cover the typical post-trigger journey for a senior.
// Source: AIC, MOH, MSF, IRAS, MOM public docs (~2026 figures).
//
// IMPORTANT: figures and thresholds drift over time. The butler should always
// frame eligibility as "you may qualify" and direct caregivers to the official
// portal to confirm current rules.

export type Scheme = {
  id: string;
  name: string;
  agency: string;
  one_liner: string;
  benefit: string;
  eligibility: string[];
  prerequisites: string[];
  documents: string[];
  application_path: string;
  processing_time: string;
  renewal: string;
  deep_link: string;
};

export const SCHEMES: Scheme[] = [
  {
    id: "FAR",
    name: "Functional Assessment Report",
    agency: "AIC-accredited assessor",
    one_liner:
      "Independent assessment of the senior's daily living needs. Prerequisite for HCG, SMF, and IDAPE.",
    benefit:
      "Free assessment that unlocks eligibility for multiple long-term-care subsidies.",
    eligibility: [
      "Anyone with declared care needs (post-discharge, mobility decline, dementia, frailty)",
    ],
    prerequisites: [],
    documents: ["Senior's NRIC", "Hospital report (if applicable)", "Medication list"],
    application_path:
      "Easiest: ask the hospital MSW before discharge — they can arrange it. Otherwise visit any AIC Link.",
    processing_time: "~1 hour assessment, result in ~3 working days",
    renewal: "Re-do if condition changes materially (typically 12 months)",
    deep_link: "https://www.aic.sg",
  },
  {
    id: "HCG",
    name: "Home Caregiving Grant",
    agency: "AIC",
    one_liner:
      "Monthly cash grant to defray caregiving costs for seniors with permanent moderate-to-severe care needs.",
    benefit:
      "S$400/month (higher tier S$600/month from April 2026 for households earning ≤ S$4,800/month per capita).",
    eligibility: [
      "Singapore Citizen senior",
      "Permanently needs help with at least 3 ADLs (Activities of Daily Living)",
      "Per capita household income ≤ S$3,600/month (standard tier) or ≤ S$4,800/month (higher tier from April 2026)",
    ],
    prerequisites: ["FAR"],
    documents: [
      "FAR result",
      "Senior's NRIC",
      "Income docs (CPF statement, payslips, IRAS NOA)",
    ],
    application_path:
      "Apply via eFASS (https://www.aic.sg/efass) with Singpass, or paper form, or walk into AIC Link.",
    processing_time: "~6–8 weeks",
    renewal: "Reassessment every 24 months; income re-declared annually",
    deep_link: "https://www.aic.sg/financial-assistance/home-caregiving-grant",
  },
  {
    id: "SMF",
    name: "Seniors' Mobility & Enabling Fund",
    agency: "AIC",
    one_liner:
      "Subsidy for assistive devices (walkers, wheelchairs, hospital beds, hearing aids) and home healthcare items.",
    benefit:
      "Up to 90% subsidy depending on per capita household income; one-off and recurring components.",
    eligibility: [
      "Singapore Citizen senior aged 60+",
      "Assessed need for the device (typically via FAR or hospital therapist)",
      "Per capita household income ≤ S$2,800/month",
    ],
    prerequisites: ["FAR"],
    documents: ["FAR result", "Device quote from approved supplier", "Income docs"],
    application_path:
      "Often initiated by hospital therapist on discharge. Otherwise apply via form.gov.sg or AIC Link.",
    processing_time: "~4 weeks",
    renewal: "As-needed for new devices; recurring items reviewed annually",
    deep_link: "https://www.aic.sg/financial-assistance/seniors-mobility-and-enabling-fund",
  },
  {
    id: "IDAPE",
    name: "Interim Disability Assistance Programme for the Elderly",
    agency: "AIC",
    one_liner:
      "Monthly cash grant for severely disabled seniors who do not qualify for ElderShield or CareShield Life.",
    benefit: "S$150–S$250/month based on per capita household income.",
    eligibility: [
      "Singapore Citizen senior aged 70+",
      "Severe disability (≥ 3 ADL needs)",
      "Not covered by ElderShield or CareShield Life",
      "Per capita household income ≤ S$2,800/month",
    ],
    prerequisites: ["FAR"],
    documents: ["FAR result", "Senior's NRIC", "Income docs"],
    application_path: "Apply via eFASS with Singpass, or AIC Link.",
    processing_time: "~6–8 weeks",
    renewal: "Reassessment every 24 months",
    deep_link: "https://www.aic.sg/financial-assistance/idape",
  },
  {
    id: "CHAS",
    name: "Community Health Assist Scheme",
    agency: "MOH",
    one_liner:
      "Subsidies at participating GPs and dental clinics for chronic conditions and acute care.",
    benefit:
      "Tiered subsidies (Blue, Orange, Green) for GP visits, chronic disease management, and dental care.",
    eligibility: [
      "All Singapore Citizens (Pioneer/Merdeka Generation auto-qualify for higher tiers)",
      "Per capita household income ≤ S$2,300/month (Blue/Orange) or all incomes (Green)",
    ],
    prerequisites: [],
    documents: ["NRIC", "Income docs (or AGI auto-pulled via Singpass)"],
    application_path:
      "Online at https://www.chas.sg/apply with Singpass (caregiver can apply on behalf of household), or paper form by mail.",
    processing_time: "Usually instant for online applications",
    renewal: "Card valid 2 years; auto-renewal for some categories",
    deep_link: "https://www.chas.sg/apply",
  },
  {
    id: "ComCare",
    name: "ComCare Long-Term Assistance / Short-to-Medium-Term Assistance",
    agency: "MSF",
    one_liner:
      "Cash assistance for households with little or no income, including those caring for a senior with no other support.",
    benefit:
      "Monthly cash, MediShield Life premium subsidies, and other support; amount depends on household assessment.",
    eligibility: [
      "Singapore Citizen / PR",
      "Little or no income / savings",
      "No family support (or family unable to support)",
    ],
    prerequisites: [],
    documents: ["NRIC", "Income/employment docs", "Bank statements"],
    application_path:
      "Apply in-portal via SupportGoWhere with Singpass + MyInfo prefill, or visit any Social Service Office.",
    processing_time: "~10 working days",
    renewal: "Periodically reassessed",
    deep_link: "https://supportgowhere.life.gov.sg/schemes/CJHJsvLn/comcare-assistance",
  },
  {
    id: "PG_MG",
    name: "Pioneer / Merdeka Generation Benefits",
    agency: "MOH",
    one_liner:
      "Auto-conferred lifetime benefits for Pioneer Generation (born ≤ 1949) and Merdeka Generation (born 1950–1959).",
    benefit:
      "MediSave top-ups, outpatient subsidies (CHAS Blue), MediShield Life premium subsidies, disability assistance top-up.",
    eligibility: [
      "Pioneer: SG Citizen born on or before 31 Dec 1949, citizenship by 1986",
      "Merdeka: SG Citizen born 1950–1959, citizenship by 1996",
    ],
    prerequisites: [],
    documents: [],
    application_path:
      "No application needed — auto-conferred. Card mailed to eligible seniors.",
    processing_time: "n/a",
    renewal: "Lifetime",
    deep_link: "https://www.moh.gov.sg/managing-expenses/schemes-and-subsidies",
  },
  {
    id: "ParentRelief",
    name: "Parent / Handicapped Parent Relief (IRAS)",
    agency: "IRAS",
    one_liner:
      "Tax relief for caregivers supporting a parent (or in-law / grandparent).",
    benefit:
      "Up to S$9,000 per parent (S$14,000 if handicapped) per year, claimable by the supporting child or split between siblings.",
    eligibility: [
      "Caregiver is a SG tax resident",
      "Parent aged 55+ (or any age if handicapped)",
      "Parent's annual income ≤ S$8,000 (waived if handicapped)",
      "Caregiver provided ≥ S$2,000 support during the year",
    ],
    prerequisites: [],
    documents: [
      "No documents at filing time; keep records of support provided in case IRAS audits",
    ],
    application_path:
      "Claim during annual tax filing on the IRAS portal (March–April).",
    processing_time: "Filed annually with tax return",
    renewal: "Re-claim every tax year",
    deep_link:
      "https://www.iras.gov.sg/taxes/individual-income-tax/basics-of-individual-income-tax/personal-reliefs-and-tax-rebates/parent-relief-handicapped-parent-relief",
  },
  {
    id: "FDWLevyConcession",
    name: "Foreign Domestic Worker Levy Concession",
    agency: "MOM",
    one_liner:
      "Reduced FDW monthly levy when the household includes a senior or person with a care need.",
    benefit:
      "Concessionary levy of S$60/month (vs S$300 standard) for one FDW per qualifying household.",
    eligibility: [
      "FDW employer has a SG Citizen senior aged 67+ in the household, OR",
      "Senior aged 60–66 with a medical certificate confirming care need, OR",
      "Person with disability or young child in household (separate criteria)",
    ],
    prerequisites: [],
    documents: ["Senior's NRIC", "Doctor's medical certificate (if senior is 60–66)"],
    application_path:
      "Apply via the FDW Levy Concession portal on the MOM website with Singpass.",
    processing_time: "~3 working days",
    renewal: "Reviewed when senior's status or household composition changes",
    deep_link:
      "https://www.mom.gov.sg/passes-and-permits/work-permit-for-foreign-domestic-worker/foreign-domestic-worker-levy/levy-concession-for-fdw",
  },
  {
    id: "CTG",
    name: "Caregivers Training Grant",
    agency: "AIC",
    one_liner:
      "Annual subsidy for caregivers to attend approved care-related training courses.",
    benefit:
      "Up to S$400/year per care recipient for approved training courses (dementia care, basic nursing, etc.).",
    eligibility: [
      "Caregiver of a SG Citizen / PR senior or person with disability",
      "Training course is on the AIC-approved list",
    ],
    prerequisites: [],
    documents: ["Course enrolment confirmation", "Caregiver and care recipient NRICs"],
    application_path:
      "Apply via the AIC website before enrolling in the course.",
    processing_time: "~2 weeks",
    renewal: "Annual cap resets each calendar year",
    deep_link: "https://www.aic.sg/caregiving/caregivers-training-grant",
  },
];

// Compact text rendering of the KB used in the system prompt.
// Stable across requests so the prompt prefix caches.
export function schemesAsText(): string {
  return SCHEMES.map((s) => {
    const prereqs = s.prerequisites.length
      ? s.prerequisites.join(", ")
      : "none";
    const eligibility = s.eligibility.map((e) => `    - ${e}`).join("\n");
    const docs = s.documents.length ? s.documents.join("; ") : "n/a";
    return [
      `## ${s.id} — ${s.name} (${s.agency})`,
      `${s.one_liner}`,
      `Benefit: ${s.benefit}`,
      `Eligibility:`,
      eligibility,
      `Prerequisites: ${prereqs}`,
      `Documents: ${docs}`,
      `How to apply: ${s.application_path}`,
      `Processing: ${s.processing_time}`,
      `Renewal: ${s.renewal}`,
      `Link: ${s.deep_link}`,
    ].join("\n");
  }).join("\n\n");
}
