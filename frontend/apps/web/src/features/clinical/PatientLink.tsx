import { Link } from 'react-router';
import { routePath } from '@/routes/access';

/** A patient's name, opening their record. */
export function PatientLink({ id, name }: { id: number; name: string }) {
  return (
    <Link
      to={routePath('patientView', { id })}
      className="font-medium text-pen-700 underline-offset-2 hover:underline"
    >
      {name}
    </Link>
  );
}
