import { useEffect, useState } from 'react';
import { connectFeed } from './feedClient';

// Placeholder until the scene lands: it only proves the feed arrives. It must
// not touch window.api, so it also runs in a plain browser harness.
export function StageApp() {
  const [perSecond, setPerSecond] = useState(0);

  useEffect(() => {
    let count = 0;
    const off = connectFeed(() => {
      count++;
    });
    const tick = window.setInterval(() => {
      setPerSecond(count);
      count = 0;
    }, 1000);
    return () => {
      off();
      window.clearInterval(tick);
    };
  }, []);

  return (
    <div className="stage-app">
      <h1>Stage</h1>
      <p>{perSecond} messages per second</p>
    </div>
  );
}
