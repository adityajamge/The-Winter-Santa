import { Authenticator, SelectField, TextField } from '@aws-amplify/ui-react';
import type { AmplifyContext } from 'aws-amplify';
import { signUp, type SignUpInput } from 'aws-amplify/auth';

const defaultTimeZone = 'Asia/Kolkata';
const timeZones = Intl.supportedValuesOf('timeZone').filter((zone) => zone !== defaultTimeZone && zone !== 'Asia/Calcutta');

export const registrationFields = {
  signUp: {
    given_name: { order: 1, label: 'First name', isRequired: true, pattern: '.*\\S.*' },
    family_name: { order: 2, label: 'Last name', isRequired: true, pattern: '.*\\S.*' },
    email: { order: 3, isRequired: true },
    password: { order: 4, isRequired: true },
    confirm_password: { order: 5, isRequired: true },
    phone_number: { order: 6, label: 'Phone number (optional)', dialCode: '+91', isRequired: false },
  },
};

export function RegistrationFormFields() {
  return (
    <>
      <Authenticator.SignUp.FormFields />
      <TextField label="Profile picture URL (optional)" name="picture" type="url" placeholder="https://example.com/photo.jpg" />
      <TextField label="City (optional)" name="custom:city" autoComplete="address-level2" />
      <TextField label="Country (optional)" name="custom:country" autoComplete="country-name" />
      <SelectField label="Time zone (optional)" name="zoneinfo" defaultValue={defaultTimeZone}>
        <option value={defaultTimeZone}>India Standard Time (Asia/Kolkata)</option>
        {timeZones.map((zone) => <option key={zone} value={zone}>{zone.replaceAll('_', ' ')}</option>)}
      </SelectField>
    </>
  );
}

export const registrationServices = {
  async handleSignUp(...args: [SignUpInput] | [AmplifyContext, SignUpInput]) {
    const input = args.length === 1 ? args[0] : args[1];
    const userAttributes = Object.fromEntries(
      Object.entries(input.options?.userAttributes ?? {})
        .map(([key, value]) => [key, value?.trim()])
        .filter(([, value]) => Boolean(value)),
    );
    const request = {
      ...input,
      options: { ...input.options, userAttributes: { ...userAttributes, zoneinfo: userAttributes.zoneinfo ?? defaultTimeZone } },
    };
    return args.length === 1 ? signUp(request) : signUp(args[0], request);
  },
};
