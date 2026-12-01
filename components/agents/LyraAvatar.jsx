import Image from "next/image";
import { cn } from "@/lib/cn";

/**
 * LyraAvatar — LYRA ("Literature & Your Research Assistant"), the portal's
 * IntelligenceOS agent persona. The art is the approved file copied
 * byte-for-byte from ATLAS IntelligenceOS (public/agents/lyra.svg); served
 * as-is (unoptimized) and never redrawn.
 */
export default function LyraAvatar({ size = 48, className = "" }) {
  return (
    <Image
      src="/agents/lyra.svg"
      alt="LYRA"
      width={size}
      height={size}
      className={cn("shrink-0 rounded-full", className)}
      unoptimized
    />
  );
}
