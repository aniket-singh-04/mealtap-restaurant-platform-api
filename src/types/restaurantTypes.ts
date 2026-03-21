export interface IRestaurant {

  name: string;
  legalName?: string;

  gstNumber?: string;

  supportEmail: string;
  supportPhone: string;

  isActive?: boolean;
  isVerified?: boolean;

  createdAt: Date;
  updatedAt: Date;
}
