import { Link } from 'react-router-dom';
import { Drawer } from './Badges.jsx';
import { IconDownload } from './Icons.jsx';

/**
 * The account menu on a phone.
 *
 * On a computer these live at the bottom of the side menu. A phone has only
 * the tab bar, so until now there was no way on a phone to reach Plan &
 * billing, download your data, or sign out. The Today page opens this.
 */
export default function AccountSheet({ user, onClose, onSignOut }) {
  return (
    <Drawer title={user.full_name || 'Your account'} sub="Your account" onClose={onClose}>
      <p className="small muted" style={{ marginTop: 0 }}>Signed in as {user.email}</p>
      <div className="list">
        <Link className="btn block" to="/billing" onClick={onClose}>Plan &amp; billing</Link>
        <Link className="btn block" to="/billing#data" onClick={onClose}><IconDownload />Download your data</Link>
        <button className="btn block ghost danger" onClick={onSignOut}>Sign out</button>
      </div>
      {user.home_address
        ? <p className="small muted">Trips start from {user.home_address}. To change it or your password, use GoMichi on a computer for now.</p>
        : <p className="small muted">To set where your trips start, or to change your password, use GoMichi on a computer for now.</p>}
    </Drawer>
  );
}
