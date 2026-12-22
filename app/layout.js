import Nav from './components/Nav';
import './style.css';

export const metadata = {
  title: 'Prowider — Lead Distribution',
  description: 'Service enquiry intake, automatic lead routing, and provider dashboard.'
};

export default function Layout({ children }) {
  return (
    <html lang="en">
      <body>
        <Nav />
        <main>{children}</main>
        <footer className="site-footer">
          <span>Prowider Lead Desk</span>
          <span>Use sample data for testing</span>
        </footer>
      </body>
    </html>
  );
}
