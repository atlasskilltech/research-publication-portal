"use client";

import { useEffect, useState } from "react";

/** Hero photo slider: cross-fades every 5s; the dots pick a slide. */
export default function HeroCarousel({ images }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused || images.length < 2) return undefined;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return undefined;
    const id = setInterval(() => setIndex((i) => (i + 1) % images.length), 5000);
    return () => clearInterval(id);
  }, [paused, images.length]);

  return (
    <>
      <div
        className="relative aspect-[552/506] w-full overflow-hidden rounded-[10px] bg-[#ddd] xl:rounded-[calc(var(--u)*10)]"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        aria-roledescription="carousel"
        aria-label="Moments from previous editions of AIDC"
      >
        {images.map((img, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={img.src}
            src={img.src}
            alt={img.alt}
            width={551}
            height={506}
            loading={i === 0 ? "eager" : "lazy"}
            fetchPriority={i === 0 ? "high" : undefined}
            aria-hidden={i !== index}
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-700 ${i === index ? "opacity-100" : "opacity-0"}`}
          />
        ))}
      </div>
      <div className="mt-4 flex justify-end gap-2.5 pr-0.5 xl:mt-[calc(var(--u)*24)] xl:gap-[calc(var(--u)*10)]" role="tablist" aria-label="Choose a photo">
        {images.map((img, i) => (
          <button
            key={img.src}
            type="button"
            role="tab"
            aria-selected={i === index}
            aria-label={`Photo ${i + 1} of ${images.length}`}
            onClick={() => setIndex(i)}
            className={`size-[9px] rounded-full transition-colors xl:size-[calc(var(--u)*10)] ${i === index ? "bg-[#c9c9c9]" : "bg-[#e3e3e3] hover:bg-[#d3d3d3]"}`}
          />
        ))}
      </div>
    </>
  );
}
