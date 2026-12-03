import { ApplicantPathway, applicantMetadata } from "@/components/applicant-pathway";
import { getApplicantType } from "@/content/applicant-types";

const applicant = getApplicantType("individuals");

export const metadata = applicantMetadata(applicant);

export default function ApplicantPage() {
  return <ApplicantPathway applicant={applicant} />;
}
