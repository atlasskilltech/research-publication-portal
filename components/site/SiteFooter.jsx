import Image from "next/image";

const LOGO_W = 1064; const LOGO_H = 111; // public/brand/atlas-4-schools-horizontal.svg viewBox

/** Footer shared by every public page (home, sign-in, register, published research). */
export default function SiteFooter({ wide = false }) {
  return (
    <footer className="border-t border-line bg-white">
      <div className={`flex flex-col items-center justify-between gap-4 px-4 py-6 sm:flex-row sm:px-6 mx-auto ${wide ? "max-w-7xl lg:px-10" : "max-w-6xl"}`}>
        <Image src="/brand/atlas-4-schools-horizontal.svg" alt="ATLAS SkillTech University — ISDI, ISME, uGDX and Law" width={LOGO_W} height={LOGO_H} className="h-7 w-auto max-w-full shrink-0" unoptimized />
        <p className="text-center text-xs text-muted sm:text-right">
          Research Publication Portal · © ATLAS SkillTech University, Mumbai
        </p>
      </div>
    </footer>
  );
}
