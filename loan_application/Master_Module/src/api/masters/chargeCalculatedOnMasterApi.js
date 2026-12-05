import axiosInstance from '../axiosInstance';

/**
 * @typedef {Object} ChargeCalculatedOnMaster
 * @property {number} [chargeCalculatedOnId]
 * @property {string} chargeCalculatedOnCode
 * @property {string} chargeCalculatedOnName
 * @property {boolean|number} isActive
 * @property {number} [createdBy]
 * @property {string} [createdAt]
 * @property {number} [modifiedBy]
 * @property {string} [modifiedAt]
 */

export const getChargeCalculatedOns = async (params = {}) => {
  const response = await axiosInstance.get('/ChargeCalculatedOnMaster', { params });
  return response.data;
};

export const getChargeCalculatedOnById = async (id) => {
  const response = await axiosInstance.get(`/ChargeCalculatedOnMaster/${encodeURIComponent(id)}`);
  return response.data;
};

export const createChargeCalculatedOn = async (data) => {
  const response = await axiosInstance.post('/ChargeCalculatedOnMaster', data);
  return response.data;
};

export const updateChargeCalculatedOn = async (id, data) => {
  const response = await axiosInstance.put(`/ChargeCalculatedOnMaster/${encodeURIComponent(id)}`, data);
  return response.data;
};

export const deleteChargeCalculatedOn = async (id) => {
  const response = await axiosInstance.delete(`/ChargeCalculatedOnMaster/${encodeURIComponent(id)}`);
  return response.data;
};
