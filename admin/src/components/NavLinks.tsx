"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

import { Icon, type IconName } from "@/components/Icon";
import ui from "./ui.module.css";

const nav: { href: string; label: string; short: string; icon: IconName }[] = [
  { href: "/", label: "프로젝트 목록", short: "목록", icon: "grid" },
  { href: "/upload", label: "새 업로드", short: "업로드", icon: "upload" },
  { href: "/ad-rewards", label: "광고 보상", short: "광고", icon: "gift" },
  { href: "/guardian-consents", label: "보호자 동의", short: "동의", icon: "shield" },
];

export function NavLinks() {
  const pathname = usePathname();
  // Every link keeps the selected period, like the breadcrumbs.
  const range = useSearchParams().get("range");
  // Project and campaign screens belong to the list.
  const section = nav.find((item) => item.href !== "/" && pathname.startsWith(item.href))?.href ?? "/";
  return nav.map((item) => {
    const active = item.href === section;
    return (
      <Link
        key={item.href}
        href={range ? `${item.href}?range=${encodeURIComponent(range)}` : item.href}
        aria-label={item.label}
        aria-current={active ? "page" : undefined}
        className={`${ui.navItem} ${active ? ui.navActive : ""}`}
      >
        <Icon name={item.icon} />
        <span className={ui.navLabel}>{item.label}</span>
        <span className={ui.navShort}>{item.short}</span>
      </Link>
    );
  });
}
