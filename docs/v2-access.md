# Employee access

After draining v1 and updating the existing pool, confirm self-registration is disabled and both groups exist. In the AWS Console select the correct region, Cognito → User pools → the pool matching the branch outputs → Users → Create user. Use the administrator’s verified work email as login. Supply a private temporary password and use secure delivery. Add the user only to Admin. At /login change the password, sign out and sign back in for fresh group claims. Repeat for each administrator. Manage Admin users only in the console. Never reuse a managed staff account as an administrator.

Staff use the same email login, a separate employee code, first-login password change and the built-in password recovery flow. Group membership alone does not activate a staff profile. Users with neither role or both roles are denied.
