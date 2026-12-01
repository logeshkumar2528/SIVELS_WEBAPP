import axiosInstance from '../axiosInstance';

/**
 * @typedef {Object} ChequeTypeMaster
 * @property {number} [chequeTypeId]
 * @property {string} chequeTypeCode
 * @property {string} chequeTypeName
 * @property {boolean|number} isActive
 * @property {number} [createdBy]
 * @property {string} [createdAt]
 * @property {number} [modifiedBy]
 * @property {string} [modifiedAt]
 */

export const getChequeTypes = async () => {
  const response = await axiosInstance.get('/ChequeTypeMaster');
  return response.data;
};

export const getChequeTypeById = async (id) => {
  const response = await axiosInstance.get(`/ChequeTypeMaster/${encodeURIComponent(id)}`);
  return response.data;
};

export const createChequeType = async (data) => {
  const response = await axiosInstance.post('/ChequeTypeMaster', data);
  return response.data;
};

export const updateChequeType = async (id, data) => {
  const response = await axiosInstance.put(`/ChequeTypeMaster/${encodeURIComponent(id)}`, data);
  return response.data;
};

export const deleteChequeType = async (id) => {
  const response = await axiosInstance.delete(`/ChequeTypeMaster/${encodeURIComponent(id)}`);
  return response.data;
};
