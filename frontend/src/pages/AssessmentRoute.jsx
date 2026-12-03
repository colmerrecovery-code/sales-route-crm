import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { AssessmentPage } from '../components/Assessments.jsx';
import { EmailWriter } from '../components/FollowUps.jsx';

/* Where the "<customer> answered your questions" email lands. */
export default function AssessmentRoute() {
  const { id } = useParams();
  const [writing, setWriting] = useState(null);
  return (
    <>
      <AssessmentPage id={id} onWrite={setWriting} />
      {writing && <EmailWriter to={writing} onClose={() => setWriting(null)} />}
    </>
  );
}
