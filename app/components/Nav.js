'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const LINKS = [
  { href: '/request-service', label: 'Request Service' },
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/test-tools', label: 'Test Tools' }
];

export default function Nav() {
  const pathname = usePathname();
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href="/request-service" className="brand">
          <img src="/logo.svg" width={26} height={26} alt="" />
          <span>Prowider</span>
        </Link>
        <nav aria-label="Primary">
          {LINKS.map(link => {
            const active = pathname === link.href || (link.href === '/request-service' && pathname === '/');
            return (
              <Link
                key={link.href}
                href={link.href}
                className={active ? 'nav-link active' : 'nav-link'}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
