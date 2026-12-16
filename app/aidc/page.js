import { Roboto } from "next/font/google";
import AidcLanding from "@/components/aidc/AidcLanding";
import { CONFERENCE_NAME, CONFERENCE_SHORT } from "@/lib/authorRegistration";

const roboto = Roboto({ subsets: ["latin"], weight: "variable", display: "swap" });

export const metadata = {
  title: `${CONFERENCE_SHORT} — The Value of Design | ATLAS SkillTech University`,
  description: `${CONFERENCE_NAME}: the 3rd edition, on the value of design. Full paper submissions close 31 January 2027; the conference is on 27 March 2027 (virtual).`,
};

/** /aidc — the AIDC 2027 landing page. Registration is at /aidc/register. */
export default function AidcPage() {
  return (
    <main className={roboto.className}>
      <AidcLanding />
    </main>
  );
}
