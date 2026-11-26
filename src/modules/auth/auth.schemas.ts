import { z } from 'zod';

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

export type LoginInput = z.infer<typeof loginSchema>;

export type AuthUserDto = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: 'ADMIN' | 'MANAGER' | 'AGENT' | 'VIEWER';
  organizationId: string;
  organizationSlug: string;
};

export type LoginResultDto = {
  token: string;
  user: AuthUserDto;
};
