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
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect width="24" height="24" rx="6" fill="#0f172a" />
            <path d="M7.5 17V7.5h5.2a3.3 3.3 0 0 1 0 6.6H10" stroke="#fff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="16.5" cy="16.5" r="2" fill="#38bdf8" />
          </svg>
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
