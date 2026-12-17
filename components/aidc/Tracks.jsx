"use client";

import { useState } from "react";
import { X, Lines } from "./primitives";

const TABS = [
  { key: "areas", label: "Possible areas include" },
  { key: "questions", label: "Questions to consider" },
];

/**
 * "08 Tracks. One shared question." Each track shows its number, title and
 * strapline, plus two tabs that open its panel (click the open tab again to
 * close it). The areas list fills two columns, half the items in each.
 */
export default function Tracks({ tracks }) {
  // { [trackNo]: "areas" | "questions" } for the open panels.
  const [open, setOpen] = useState({});

  return (
    <ol className="mt-8 xl:mt-0">
      {tracks.map((tr) => {
        const hasDetail = Boolean(tr.areas || tr.questions);
        const tab = open[tr.no];
        const panelId = `aidc-track-${tr.no}-panel`;
        return (
          <li key={tr.no} className="relative pb-8 xl:pb-[calc(var(--u)*29)]">
            <div className="relative xl:h-[calc(var(--u)*175)]">
              <X t={6} l={0} w={1043} fs={15.5} lh={16} className="flex items-center gap-2 text-[13px] font-bold tracking-[0.12em] text-[var(--aidc-purple)]">
                <span>{tr.no}</span>
                <span className="h-px flex-1 bg-[#b98fc0]" aria-hidden="true" />
              </X>
              <X as="h3" t={46} l={6} fs={38} lh={44} className="mt-3 text-2xl font-bold uppercase tracking-[0.06em] text-[var(--aidc-purple)]">
                {tr.title}
              </X>
              <X t={123} l={2} fs={24} lh={37} className="aidc-lines mt-2 text-lg text-[var(--aidc-ink)]">
                <Lines lines={tr.sub} />
              </X>

              {hasDetail && (
                <X t={110} l={487} w={556} h={52} className="mt-5 xl:mt-0">
                  <div role="tablist" aria-label={`${tr.title} details`} className="relative flex border-b border-[#cfcfcf] xl:h-full">
                    {TABS.map((t) => {
                      const active = tab === t.key;
                      return (
                        <button
                          key={t.key}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          aria-expanded={active}
                          aria-controls={panelId}
                          onClick={() => setOpen((o) => ({ ...o, [tr.no]: active ? undefined : t.key }))}
                          className={`-mb-px flex-1 border-b-2 pb-2 text-left text-[15px] transition-colors xl:flex xl:items-start xl:pb-0 xl:pt-[calc(var(--u)*8)] xl:text-[length:calc(var(--u)*21.6)] xl:leading-[calc(var(--u)*25)] ${
                            t.key === "areas" ? "xl:max-w-[calc(var(--u)*279)]" : ""
                          } ${
                            active || (!tab && t.key === "areas")
                              ? "border-[var(--aidc-purple)] font-semibold text-[var(--aidc-purple)]"
                              : "border-transparent text-[#b4b4b4] hover:text-[#8a8a8a]"
                          }`}
                        >
                          {t.label}
                        </button>
                      );
                    })}
                  </div>
                </X>
              )}
            </div>

            {hasDetail && tab && (
              <div
                id={panelId}
                role="tabpanel"
                className="pt-4 text-[15px] leading-7 xl:ml-[calc(var(--u)*487)] xl:w-[calc(var(--u)*556)] xl:pt-0 xl:text-[length:calc(var(--u)*17)] xl:leading-[calc(var(--u)*29)]"
              >
                {tab === "areas" ? (
                  <ul
                    className="grid list-disc gap-x-8 pl-5 text-[var(--aidc-purple)] sm:grid-flow-col sm:grid-cols-2 sm:grid-rows-[repeat(var(--rows),auto)]"
                    style={{ "--rows": Math.ceil(tr.areas.length / 2) }}
                  >
                    {tr.areas.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                ) : (
                  <ul className="list-disc pl-5 text-[#3b3b3b]">
                    {tr.questions.map((q) => (
                      <li key={q}>{q}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
