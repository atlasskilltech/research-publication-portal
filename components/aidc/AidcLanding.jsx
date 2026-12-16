/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import "./aidc.css";
import { ART } from "./art";
import { X, Lines, Art, ArrowUpRight, ArrowRight } from "./primitives";
import HeroCarousel from "./HeroCarousel";
import Tracks from "./Tracks";
import {
  REGISTER_HREF, TEMPLATE_URL, NAV, HERO_IMAGES, KEY_DATES, VALUE, ABOUT, THEME, TRACKS, SUBMISSION,
  TIMELINE, FEES, CHIEF_PATRON, PATRONS, CHAIR, TEAM, TAGLINE, FOOTER_LINKS, ENQUIRIES,
} from "./content";

/*
 * AIDC 2027 landing page, built from the Figma frame "ADIC 2027 - Landing page"
 * (1728 × 11768). Numbers given to <X> are design pixels on that frame; see
 * aidc.css for how they scale. Three stages: A (header → theme), the tracks
 * list (flows, so a track can open), and C (submission → footer).
 */

const A_H = 3218; // header … conference theme
const C_Y = 5330; // submission format … footer
const C_H = 11768 - C_Y;

/** Section label such as "01 / THE VALUE OF DESIGN". */
function Eyebrow({ t, l, children, className = "", fs = 15 }) {
  return (
    <X as="p" t={t} l={l} fs={fs} lh={18} className={`text-[13px] font-semibold uppercase tracking-[0.02em] ${className}`}>
      {children}
    </X>
  );
}

/** Anchor at a section's top, so the header links scroll there on every layout. */
function Anchor({ id, y }) {
  return <X as="span" id={id} t={y} l={0} h={0} className="block scroll-mt-4" aria-hidden="true" />;
}

function TemplateButton({ t, l, w, h, className = "", fs = 15, padL = 22 }) {
  const inner = (
    <>
      <span>Download Full Paper Template</span>
      <ArrowUpRight className="size-5 shrink-0 xl:size-[calc(var(--u)*24)]" />
    </>
  );
  const cls = `inline-flex items-center justify-between gap-4 rounded-md px-4 py-3 text-[15px] font-medium xl:gap-0 xl:rounded-[calc(var(--u)*6)] xl:pl-[var(--pl)] xl:pr-[calc(var(--u)*22)] xl:py-0 xl:text-[length:var(--fs)] ${className}`;
  const vars = { "--pl": `calc(var(--u) * ${padL})`, "--fs": `calc(var(--u) * ${fs})` };
  return (
    <X t={t} l={l} w={w} h={h} className="mt-3 xl:mt-0">
      {TEMPLATE_URL ? (
        <a href={TEMPLATE_URL} target="_blank" rel="noopener noreferrer" className={`${cls} h-full w-full`} style={vars}>
          {inner}
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      ) : (
        <span
          role="button"
          aria-disabled="true"
          title="The full paper template will be available here soon."
          className={`${cls} h-full w-full cursor-not-allowed`}
          style={vars}
        >
          {inner}
        </span>
      )}
    </X>
  );
}

export default function AidcLanding() {
  return (
    <div className="aidc" id="top">
      {/* ================= Stage A: header, hero, key dates, 01–03 ================= */}
      <div className="aidc-stage" style={{ "--h": A_H }}>
        <Art y0={0} h={A_H} art={ART.A} />

        {/* ---- Header ---- */}
        <header className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 pb-6 pt-5 xl:contents">
          <X t={55} l={150} w={160} className="shrink-0">
            <img src="/aidc/aidc-27-logo.png" alt="AIDC 2027 — ATLAS International Design Conference" width={427} height={276} className="h-14 w-auto xl:h-auto xl:w-full" />
          </X>
          <X t={86} l={346} w={411} className="hidden sm:block">
            <img src="/brand/atlas-4-schools-horizontal.svg" alt="ATLAS SkillTech University — ISDI, ISME, uGDX and Law" width={1064} height={111} className="h-7 w-auto xl:h-auto xl:w-full" />
          </X>
          <nav aria-label="Conference" className="order-3 flex w-full gap-5 overflow-x-auto text-sm md:order-none md:ml-auto md:w-auto xl:contents">
            {NAV.map((item, i) => (
              <X key={item.href} as="a" href={item.href} t={101} l={[1012, 1199, 1302][i]} fs={14} lh={18} className="whitespace-nowrap text-[var(--aidc-ink)] hover:text-[var(--aidc-pink)]">
                {item.label}
              </X>
            ))}
          </nav>
          <X t={81} l={1405} w={174} h={52} className="ml-auto md:ml-0">
            <Link
              href={REGISTER_HREF}
              className="inline-flex h-full w-full items-center justify-center gap-2 rounded-lg bg-[var(--aidc-pink)] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#d40c69] xl:gap-[calc(var(--u)*10)] xl:rounded-[calc(var(--u)*8)] xl:p-0 xl:text-[length:calc(var(--u)*14.2)]"
            >
              Submit Abstract <ArrowRight className="size-4 xl:size-[calc(var(--u)*20)]" />
            </Link>
          </X>
        </header>

        {/* ---- Hero ---- */}
        <section aria-labelledby="aidc-title" className="px-5 pb-10 xl:contents">
          <X as="p" t={297} l={150} fs={24} lh={28} className="text-xs font-medium uppercase text-[var(--aidc-plum)] sm:text-sm">
            3rd Edition of ATLAS International Design Conference
          </X>
          <X as="p" t={297} r={1578} fs={16} lh={20} className="hidden text-[#65615f] xl:block">
            AIDC 2027 / Research. Dialogue. Possibility.
          </X>
          <X as="h1" id="aidc-title" t={357} l={150} fs={154} lh={179} className="aidc-lines mt-3 text-5xl font-bold uppercase leading-[0.95] sm:text-7xl">
            The Value <br className="aidc-br" />
            of <span className="xl:ml-[calc(var(--u)*21)] xl:tracking-[-0.026em]">Design</span>
          </X>
          <X as="p" t={711} l={150} fs={36} lh={44} className="mt-5 text-xl sm:text-2xl">
            Reframing what design makes possible.
          </X>
          <div className="mt-7 flex flex-wrap gap-3 xl:contents">
            <X t={806} l={150} w={219} h={52}>
              <a href="#tracks" className="inline-flex h-full w-full items-center justify-between gap-4 rounded-md bg-[var(--aidc-purple)] px-4 py-3 text-[15px] font-medium text-white transition hover:bg-[#762f81] xl:gap-0 xl:rounded-[calc(var(--u)*6)] xl:px-[calc(var(--u)*22)] xl:py-0 xl:text-[length:calc(var(--u)*15)]">
                Explore all Themes <ArrowUpRight className="size-5 xl:size-[calc(var(--u)*24)]" />
              </a>
            </X>
            <TemplateButton t={806} l={382} w={296} h={52} className="border border-[#c8c8c8] text-[var(--aidc-ink)]" />
          </div>
          <X t={352} l={1026} w={552} className="mt-10 xl:mt-0">
            <HeroCarousel images={HERO_IMAGES} />
          </X>
        </section>

        {/* ---- Key dates ---- */}
        <section aria-label="Key dates" className="mx-5 mt-6 grid gap-5 rounded-[28px] bg-gradient-to-br from-[#d6197d] to-[#883994] p-7 text-[#f2f2f2] sm:grid-cols-3 xl:contents">
          {KEY_DATES.map((d, i) => (
            <div key={d.label} className="xl:contents">
              <X as="p" t={1010} l={[667, 998, 1327][i]} fs={17} lh={20} className="text-sm">{d.label}</X>
              <X as="p" t={1040} l={[667, 998, 1327][i]} fs={19} lh={22} className="mt-1 font-medium uppercase tracking-[0.11em]">{d.value}</X>
            </div>
          ))}
        </section>

        {/* ---- 01 The value of design ---- */}
        <section aria-labelledby="aidc-value" className="mt-6 bg-[#212121] px-5 py-12 text-[#f2f2f2] xl:contents">
          <Eyebrow t={1389} l={535} className="text-[#ff6fd4]">{VALUE.eyebrow}</Eyebrow>
          <X as="h2" id="aidc-value" t={1440} l={535} fs={61} lh={62} className="aidc-lines mt-3 text-3xl font-medium">
            <Lines lines={VALUE.title} />
          </X>
          <X as="p" t={1438} l={1095} fs={24} lh={37} className="aidc-lines mt-6 text-lg font-bold">
            <Lines lines={VALUE.lead} />
          </X>
          <X as="p" t={1570} l={1095} fs={16.5} lh={25} className="aidc-lines mt-4 text-[15px] leading-relaxed">
            <Lines lines={VALUE.body} />
          </X>
        </section>

        {/* ---- 02 About ---- */}
        <section aria-label="About AIDC" className="bg-[#d9d9d9] px-5 py-12 xl:contents">
          <Anchor id="about" y={1900} />
          <Eyebrow t={1973} l={538} className="text-[var(--aidc-pink)]">{ABOUT.eyebrow}</Eyebrow>
          <X as="p" t={2014} l={538} fs={18} lh={29.3} className="aidc-lines mt-4 text-[15px] leading-relaxed">
            <Lines lines={ABOUT.body} />
          </X>
          <X as="p" t={2014} l={1094} fs={30} lh={46} className="aidc-lines mt-6 text-xl font-bold text-[var(--aidc-purple)]">
            <Lines lines={ABOUT.lead} />
          </X>
          <X as="p" t={2264} l={1095} fs={18} lh={29} className="aidc-lines mt-4 text-[15px] leading-relaxed">
            <Lines lines={ABOUT.more} />
          </X>
        </section>

        {/* ---- 03 Theme ---- */}
        <section aria-labelledby="aidc-theme" className="bg-gradient-to-br from-[#d6197d] to-[#883994] px-5 py-12 text-[#f2f2f2] xl:contents">
          <Anchor id="theme" y={2600} />
          <Eyebrow t={2683} l={536}>{THEME.eyebrow}</Eyebrow>
          <X as="h2" id="aidc-theme" t={2731} l={537} fs={56} lh={59.5} className="aidc-lines mt-3 text-3xl font-medium">
            <Lines lines={THEME.title} />
          </X>
          <X as="p" t={2731} l={1094} fs={24} lh={37} className="aidc-lines mt-6 text-lg font-bold">
            <Lines lines={THEME.lead} />
          </X>
          <X as="p" t={2929} l={1094} fs={18} lh={28.5} className="aidc-lines mt-4 text-[15px] leading-relaxed">
            <Lines lines={THEME.body} />
          </X>
        </section>
      </div>

      {/* ================= 04 Tracks (flows, so a track can open) ================= */}
      <section aria-labelledby="aidc-tracks" className="px-5 py-12 xl:mx-auto xl:w-[calc(var(--u)*1728)] xl:p-0 xl:pb-[calc(var(--u)*142)]">
        <span id="tracks" className="block scroll-mt-4" aria-hidden="true" />
        <div className="relative xl:h-[calc(var(--u)*338)]">
          <Eyebrow t={178} l={535} fs={16.5} className="tracking-[0.12em] text-[var(--aidc-plum)]">04 / Sub-themes</Eyebrow>
          <X as="h2" id="aidc-tracks" t={226} l={535} fs={56} lh={64} className="mt-3 text-3xl font-medium">
            08 Tracks. One shared question.
          </X>
        </div>
        <div className="xl:ml-[calc(var(--u)*535)] xl:w-[calc(var(--u)*1043)]">
          <Tracks tracks={TRACKS} />
        </div>
      </section>

      {/* ================= Stage C: 05 submission … footer ================= */}
      <div className="aidc-stage" style={{ "--h": C_H }}>
        <Art y0={C_Y} h={C_H} art={ART.C} childrenBefore={5}>
          {/* Tagline band: purple field, AIDC letterforms, two circles and their lens. */}
          <rect x={-3000} y={9852} width={7728} height={876} fill="#883994" />
          <path d={ART.letters} fill="#B586BB" />
          <path d="M864 9853 A491 491 0 0 1 864 10410 A491 491 0 0 1 864 9853 Z" fill="#E02A76" />
          <circle cx={460} cy={10132} r={491} fill="none" stroke="#D9D9D9" strokeWidth={4} />
          <circle cx={1268} cy={10132} r={491} fill="none" stroke="#D9D9D9" strokeWidth={4} />
          <path d="M739 10133.5H1010" stroke="#D9D9D9" strokeWidth={4} />
        </Art>

        {/* ---- 05 Submission ---- */}
        <section aria-labelledby="aidc-submission" className="bg-gradient-to-br from-[#883994] to-[#5a2663] px-5 py-12 text-[#f2f2f2] xl:contents">
          <Anchor id="submission" y={5330} />
          <Eyebrow t={C(5533)} l={535}>{SUBMISSION.eyebrow}</Eyebrow>
          <X as="h2" id="aidc-submission" t={C(5584)} l={535} fs={60} lh={58} className="aidc-lines mt-3 text-3xl font-medium">
            <Lines lines={SUBMISSION.title} />
          </X>
          <div className="mt-8 space-y-8 xl:contents">
            {SUBMISSION.categories.map((cat, ci) => {
              const y = ci === 0 ? 5543 : 5886;
              const [titleOff, itemOff] = ci === 0 ? [62, 124] : [74, 136];
              return (
                <div key={cat.label} className="xl:contents">
                  <X as="p" t={C(y)} l={1022} fs={37} lh={42} className="text-sm font-medium uppercase tracking-[0.5em] xl:tracking-[0.53em]">{cat.label}</X>
                  <X as="h3" t={C(y + titleOff)} l={1022} fs={36} lh={40} className="mt-1 text-xl font-semibold text-[#d9a8e0]">{cat.title}</X>
                  <ul className="mt-3 space-y-2 xl:contents">
                    {cat.items.map(([label, text], i) => (
                      <X as="li" key={label} t={C(y + itemOff + i * 43.5)} l={1022} fs={18} lh={22} className="text-[15px] xl:whitespace-nowrap">
                        <strong className="font-semibold text-white">{label} -</strong>{" "}
                        <span className="text-[#dcb9e0]">{text}</span>
                      </X>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>

        {/* ---- 06 Timeline ---- */}
        <section aria-labelledby="aidc-timeline" className="bg-[#212121] px-5 py-12 text-[#f2f2f2] xl:contents">
          <Anchor id="timeline" y={C(6168)} />
          <Eyebrow t={C(6271)} l={535} className="text-[var(--aidc-pink)]">06 / Timelines</Eyebrow>
          <X as="h2" id="aidc-timeline" t={C(6326)} l={535} fs={60} lh={63} className="aidc-lines mt-3 text-3xl font-medium">
            <Lines lines={["Conference", "Timeline"]} />
          </X>
          {/* 705 reaches the frame's edge; the extra width carries the rules on to the screen edge. */}
          <X as="table" t={C(6262)} l={1023} w={705 + 1200} className="mt-8 w-full border-collapse text-left xl:mt-0">
            <thead>
              <tr className="border-b-[3px] border-[#d6197d] text-[#e0287f] xl:h-[calc(var(--u)*69)] xl:align-top">
                <th scope="col" className="pb-3 text-lg font-semibold xl:w-[calc(var(--u)*401)] xl:p-0 xl:pt-[calc(var(--u)*6)] xl:text-[length:calc(var(--u)*26)] xl:leading-[calc(var(--u)*30)]">Activity</th>
                <th scope="col" className="pb-3 text-lg font-semibold xl:p-0 xl:pt-[calc(var(--u)*6)] xl:text-[length:calc(var(--u)*26)] xl:leading-[calc(var(--u)*30)]">Timeline</th>
              </tr>
            </thead>
            <tbody>
              {TIMELINE.map(([what, when], i) => {
                const last = i === TIMELINE.length - 1;
                return (
                  <tr key={what} className={`${last ? "" : "border-b-2 border-[#bcbab9]"} xl:h-[calc(var(--u)*88)] ${i === 0 ? "xl:h-[calc(var(--u)*88)]" : ""}`}>
                    <td className={`py-3 pr-4 xl:p-0 ${last ? "font-bold xl:text-[length:calc(var(--u)*24)] text-[#e0287f]" : "font-light xl:text-[length:calc(var(--u)*23.6)]"}`}>{what}</td>
                    <td className={`py-3 whitespace-nowrap xl:p-0 ${last ? "font-bold xl:text-[length:calc(var(--u)*24.5)] text-[#e0287f]" : "font-light text-[#bcbab9] xl:text-[length:calc(var(--u)*23.6)]"}`}>{when}</td>
                  </tr>
                );
              })}
            </tbody>
          </X>
        </section>

        {/* ---- 07 Fees ---- */}
        <section aria-labelledby="aidc-fees" className="bg-white px-5 py-12 xl:contents">
          <Eyebrow t={C(7185)} l={535} className="text-[var(--aidc-pink)]">07 / Fees</Eyebrow>
          <X as="h2" id="aidc-fees" t={C(7240)} l={535} fs={60} lh={64} className="aidc-lines mt-3 text-3xl font-bold text-[#a02e8d]">
            <Lines lines={["Registration", "Fees"]} />
          </X>
          <div className="mt-8 overflow-x-auto xl:contents">
            <X as="table" t={C(7215)} l={1022} w={559} className="w-full min-w-[520px] border-collapse text-left xl:min-w-0">
              <thead>
                <tr className="border-b border-[#b962a8] xl:h-[calc(var(--u)*62)] xl:align-top">
                  {["Category", "Indian Nationals", "International Participants"].map((h, i) => (
                    <th key={h} scope="col" className={`whitespace-nowrap pb-3 text-sm font-semibold xl:p-0 xl:pt-[calc(var(--u)*15)] xl:text-[length:calc(var(--u)*17)] ${["xl:w-[calc(var(--u)*206)]", "xl:w-[calc(var(--u)*196)]", ""][i]}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {FEES.map(([cat, inr, usd]) => (
                  <tr key={cat} className="border-b border-[#b962a8] xl:h-[calc(var(--u)*75)]">
                    <td className="py-3 pr-3 text-sm text-[var(--aidc-purple)] xl:p-0 xl:text-[length:calc(var(--u)*16)]">{cat}</td>
                    <td className="py-3 pr-3 text-sm font-semibold xl:p-0 xl:text-[length:calc(var(--u)*18)]">{inr}</td>
                    <td className="py-3 text-sm font-semibold xl:p-0 xl:text-[length:calc(var(--u)*18)]">{usd}</td>
                  </tr>
                ))}
              </tbody>
            </X>
          </div>
        </section>

        {/* ---- Patrons ---- */}
        <section aria-label="Patrons" className="px-5 py-12 xl:contents">
          <Anchor id="patrons" y={C(7694)} />
          <div className="grid gap-10 md:grid-cols-[minmax(0,420px)_1fr] xl:contents">
            <div className="xl:contents">
              <X as="h2" t={C(7761)} l={151} fs={23} lh={26} className="text-sm font-bold uppercase tracking-[0.12em] xl:tracking-[0.17em] text-[var(--aidc-plum)]">Chief Patron</X>
              <X t={C(7818)} l={150} w={567} h={694} className="mt-4 overflow-hidden rounded-xl bg-[#eee6ee] xl:rounded-[calc(var(--u)*10)]">
                <img src="/aidc/chief-patron.webp" alt="Dr Indu Shahani" width={567} height={578} className="block w-full" loading="lazy" />
                <p className="px-6 pt-3 text-2xl font-semibold xl:px-[calc(var(--u)*40)] xl:pt-[calc(var(--u)*10)] xl:text-[length:calc(var(--u)*36)] xl:leading-[calc(var(--u)*42)]">{CHIEF_PATRON.name}</p>
                <p className="px-6 pb-6 pt-1 text-sm text-[#5b5b5b] xl:px-[calc(var(--u)*40)] xl:pb-0 xl:pt-[calc(var(--u)*10)] xl:text-[length:calc(var(--u)*18)]">{CHIEF_PATRON.role}</p>
              </X>
            </div>
            <div className="xl:contents">
              <X as="h2" t={C(7761)} l={789} fs={23} lh={26} className="text-sm font-bold uppercase tracking-[0.12em] xl:tracking-[0.17em] text-[var(--aidc-plum)]">Patron</X>
              <ul className="mt-4 grid gap-6 sm:grid-cols-2 xl:contents">
                {PATRONS.map((col, ci) =>
                  col.map((p, i) => {
                    const ys = ci === 0 ? [7874, 8048, 8194] : [7874, 8048, 8221];
                    return (
                      <X as="li" key={p.name} t={C(ys[i])} l={ci === 0 ? 788 : 1200} fs={22} lh={26} className="w-[min(100%,330px)] xl:w-auto">
                        <span className="block text-base font-semibold xl:text-[length:inherit]">{p.name}</span>
                        <span className="aidc-lines mt-1 block text-sm leading-6 text-[#5b5b5b] xl:mt-[calc(var(--u)*5)] xl:text-[length:calc(var(--u)*19)] xl:leading-[calc(var(--u)*28.5)]">
                          <Lines lines={p.role} />
                        </span>
                      </X>
                    );
                  })
                )}
              </ul>
            </div>
          </div>
        </section>

        {/* ---- 08 Organising team ---- */}
        <section aria-labelledby="aidc-team" className="px-5 pb-14 xl:contents">
          <Eyebrow t={C(8675)} l={150} fs={13} className="text-[var(--aidc-pink)]">08 / Organising Team</Eyebrow>
          <X as="h2" id="aidc-team" t={C(8723)} l={150} fs={59.5} lh={63} className="aidc-lines mt-3 text-3xl font-bold text-[#a02e8d]">
            <Lines lines={["Organising", "Team"]} />
          </X>
          <X as="h3" t={C(8728)} l={587} fs={27} lh={32} className="mt-8 text-lg font-bold uppercase tracking-[0.5em] text-[#9c3796] xl:tracking-[0.9em]">Chair</X>
          <X t={C(8787)} l={587} w={991} h={79} className="mt-2 border-b border-[var(--aidc-purple)] pb-5 xl:pb-0">
            <p className="text-base font-semibold xl:text-[length:calc(var(--u)*22.5)] xl:leading-[calc(var(--u)*26)] xl:[margin-top:calc(var(--u)*-5)]">{CHAIR.name}</p>
            <p className="text-sm text-[#5b5b5b] xl:mt-[calc(var(--u)*9)] xl:text-[length:calc(var(--u)*19)] xl:leading-[calc(var(--u)*22)]">{CHAIR.role}</p>
          </X>
          <X as="h3" t={C(8911)} l={587} fs={27} lh={32} className="mt-8 text-lg font-bold uppercase tracking-[0.5em] text-[#9c3796] xl:tracking-[0.9em]">Team</X>
          <ul className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:contents">
            {TEAM.map((col, ci) =>
              col.map((m, i) => (
                <X as="li" key={m.name} t={C(8977 + i * 88.6)} l={[587, 935, 1276][ci]} fs={22.5} lh={26}>
                  <span className="block text-base font-semibold xl:text-[length:inherit]">{m.name}</span>
                  <span className="mt-0.5 block text-sm text-[#5b5b5b] xl:mt-[calc(var(--u)*9)] xl:text-[length:calc(var(--u)*19)] xl:leading-[calc(var(--u)*22)]">{m.role}</span>
                </X>
              ))
            )}
          </ul>
        </section>

        {/* ---- Tagline ---- */}
        <section aria-label="Conference idea" className="bg-[#883994] px-5 py-14 text-[#f2f2f2] xl:contents">
          <X as="p" t={C(10068)} r={703} fs={36} lh={59} className="aidc-lines text-2xl font-bold xl:text-right">
            <Lines lines={TAGLINE.left} />
          </X>
          <X as="p" t={C(10022)} l={1047} fs={36} lh={58} className="aidc-lines mt-6 text-2xl font-bold">
            <Lines lines={TAGLINE.right} />
          </X>
        </section>

        {/* ---- 09 Downloads ---- */}
        <section aria-labelledby="aidc-downloads" className="bg-[#212121] px-5 py-12 text-[#f2f2f2] xl:contents">
          <Eyebrow t={C(10600)} l={864}>09 / Downloads</Eyebrow>
          <X as="h2" id="aidc-downloads" t={C(10654)} l={864} fs={60} lh={63} className="aidc-lines mt-3 text-3xl font-medium text-[#a0399b]">
            <Lines lines={["Important", "Templates"]} />
          </X>
          <TemplateButton t={C(10707)} l={1217} w={361} h={49} fs={20.5} padL={35} className="bg-white text-[var(--aidc-ink)]" />
        </section>

        {/* ---- Footer ---- */}
        <footer className="px-5 py-10 xl:contents">
          <div className="flex flex-wrap items-center gap-4 xl:contents">
            <X t={C(11334)} l={150} w={132}>
              <img src="/aidc/aidc-27-logo.png" alt="AIDC 2027" width={427} height={276} className="h-14 w-auto xl:h-auto xl:w-full" loading="lazy" />
            </X>
            <div className="xl:contents">
              <X as="p" t={C(11353)} l={313} fs={21} lh={26} className="text-base">Atlas International Design Conference</X>
              <X as="p" t={C(11387)} l={313} fs={15} lh={18} className="mt-1 text-xs uppercase tracking-[0.25em] text-[#666]">The Value of Design / 2027</X>
            </div>
          </div>
          <nav aria-label="Footer" className="mt-8 grid grid-cols-2 gap-x-6 gap-y-2 text-sm xl:contents">
            {FOOTER_LINKS.map((col, ci) => (
              <ul key={ci} className="space-y-2 xl:contents">
                {col.map((link, i) => (
                  <X as="li" key={link.label} t={C(11336 + i * 32.3)} l={ci === 0 ? 1245 : 1445} fs={15} lh={18}>
                    <a href={link.href} className={link.accent ? "font-semibold text-[var(--aidc-pink)]" : "text-[var(--aidc-ink)] hover:text-[var(--aidc-pink)]"}>{link.label}</a>
                  </X>
                ))}
              </ul>
            ))}
          </nav>
          <X t={C(11494)} l={150} w={1428} h={2} className="my-8 h-0.5 bg-[#c1c1c1]" />
          <div className="flex flex-wrap items-end justify-between gap-6 xl:contents">
            <X t={C(11555)} l={150} w={556}>
              <img src="/brand/atlas-4-schools-horizontal.svg" alt="ATLAS SkillTech University — ISDI, ISME, uGDX and Law" width={1064} height={111} className="h-10 w-auto xl:h-auto xl:w-full" loading="lazy" />
            </X>
            <div className="xl:contents">
              <X as="p" t={C(11563)} r={1578} fs={14} lh={17} className="text-xs text-[#666] xl:text-right">Conference enquiries</X>
              <X as="p" t={C(11590)} r={1578} fs={17} lh={21} className="mt-1 text-sm xl:whitespace-pre xl:text-right">{ENQUIRIES}</X>
            </div>
          </div>
          <X t={C(11671)} l={150} w={1428} h={2} className="my-8 h-0.5 bg-[#c1c1c1]" />
          <div className="flex flex-wrap justify-between gap-3 text-xs xl:contents">
            <X as="p" t={C(11719)} l={150} fs={13} lh={16} className="text-[#666]">© AIDC 2027 · Atlas International Design Conference</X>
            <X as="a" href="#top" t={C(11719)} r={1578} fs={13} lh={16} className="text-[var(--aidc-pink)]">Back to top ↑</X>
          </div>
        </footer>
      </div>
    </div>
  );
}

/** Stage C positions are measured on the full frame; make them relative to the stage. */
function C(y) {
  return y - C_Y;
}
