import Image from "next/image";
import Link from "next/link";

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2.5 font-semibold tracking-tight">
      <Image src="/chippi.png" alt="" width={32} height={32} className="rounded-lg" priority />
      <span className="hidden whitespace-nowrap sm:inline">Chippi Assistant</span>
    </Link>
  );
}
