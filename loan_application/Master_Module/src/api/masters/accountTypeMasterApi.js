import axiosInstance from '../axiosInstance';

/**
 * @typedef {Object} AccountTypeMaster
 * @property {number} [accountTypeId]
 * @property {string} accountTypeCode
 * @property {string} accountTypeName
 * @property {boolean|number} isActive
 * @property {number} [createdBy]
 * @property {string} [createdAt]
 * @property {number} [modifiedBy]
 * @property {string} [modifiedAt]
 */

export const getAccountTypes = async () => {
  const response = await axiosInstance.get('/AccountTypeMaster');
  return response.data;
};

export const getAccountTypeById = async (id) => {
  const response = await axiosInstance.get(`/AccountTypeMaster/${encodeURIComponent(id)}`);
  return response.data;
};

export const createAccountType = async (data) => {
  const response = await axiosInstance.post('/AccountTypeMaster', data);
  return response.data;
};

export const updateAccountType = async (id, data) => {
  const response = await axiosInstance.put(`/AccountTypeMaster/${encodeURIComponent(id)}`, data);
  return response.data;
};

export const deleteAccountType = async (id) => {
  const response = await axiosInstance.delete(`/AccountTypeMaster/${encodeURIComponent(id)}`);
  return response.data;
};
