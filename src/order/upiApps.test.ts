import { upiApps } from './upiApps';

const URI = 'upi://pay?pa=BHARATPE2D0D0P9K5W22344@unitype&pn=Bowl%20Sowl&am=119.00&cu=INR&tn=Bowl%20Sowl%20BS-261222-K7Q2';

describe('Pay with … buttons', () => {
  it('Android: opens exactly that app (even if WhatsApp is the default), with the order reference', () => {
    const a = upiApps(URI, 'BS-261222-K7Q2', true);
    expect(a.map((x) => x.name)).toEqual(['PhonePe', 'Google Pay', 'Paytm', 'BHIM', 'Other UPI app']);
    expect(a[0].href).toBe('intent://pay?pa=BHARATPE2D0D0P9K5W22344@unitype&pn=Bowl%20Sowl&am=119.00&cu=INR&tn=Bowl%20Sowl%20BS-261222-K7Q2&tr=BS261222K7Q2#Intent;scheme=upi;package=com.phonepe.app;end');
    expect(a[1].href).toContain('package=com.google.android.apps.nbu.paisa.user;end');
    expect(a[4].href).toBe(URI + '&tr=BS261222K7Q2');
  });
  it('iPhone: each app\'s own link with the same amount', () => {
    const a = upiApps(URI, 'BS-261222-K7Q2', false);
    expect(a[0].href).toBe('phonepe://pay?pa=BHARATPE2D0D0P9K5W22344@unitype&pn=Bowl%20Sowl&am=119.00&cu=INR&tn=Bowl%20Sowl%20BS-261222-K7Q2');
    expect(a[1].href.startsWith('gpay://upi/pay?pa=')).toBe(true);
    expect(a[2].href.startsWith('paytmmp://pay?pa=')).toBe(true);
  });
});
