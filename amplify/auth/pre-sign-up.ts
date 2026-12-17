import type { PreSignUpTriggerHandler } from 'aws-lambda';

export const handler: PreSignUpTriggerHandler = async (event) => {
  if (event.triggerSource !== 'PreSignUp_SignUp') return event;

  const { given_name, family_name, picture } = event.request.userAttributes;
  if (!given_name?.trim() || !family_name?.trim()) {
    throw new Error('Enter your first and last names.');
  }
  if (picture && (!URL.canParse(picture) || !/^https?:\/\//i.test(picture))) {
    throw new Error('Enter an HTTP or HTTPS URL for your profile picture.');
  }

  return event;
};
