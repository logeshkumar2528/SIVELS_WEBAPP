import axiosInstance from '../axiosInstance';

/**
 * @typedef {Object} ChequeStatusMaster
 * @property {number} [chequeStatusId]
 * @property {string} chequeStatusCode
 * @property {string} chequeStatusName
 * @property {boolean|number} isActive
 * @property {number} [createdBy]
 * @property {string} [createdAt]
 * @property {number} [modifiedBy]
 * @property {string} [modifiedAt]
 */

export const getChequeStatuses = async () => {
  const response = await axiosInstance.get('/ChequeStatusMaster');
  return response.data;
};

export const getChequeStatusById = async (id) => {
  const response = await axiosInstance.get(`/ChequeStatusMaster/${encodeURIComponent(id)}`);
  return response.data;
};

export const createChequeStatus = async (data) => {
  const response = await axiosInstance.post('/ChequeStatusMaster', data);
  return response.data;
};

export const updateChequeStatus = async (id, data) => {
  const response = await axiosInstance.put(`/ChequeStatusMaster/${encodeURIComponent(id)}`, data);
  return response.data;
};

export const deleteChequeStatus = async (id) => {
  const response = await axiosInstance.delete(`/ChequeStatusMaster/${encodeURIComponent(id)}`);
  return response.data;
};
