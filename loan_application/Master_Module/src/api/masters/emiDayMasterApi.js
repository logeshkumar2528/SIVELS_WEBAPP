import axiosInstance from '../axiosInstance';

/**
 * @typedef {Object} EmiDayMaster
 * @property {number} [emiDayMasterId]
 * @property {number} dayOfMonth
 * @property {string} displayName
 * @property {boolean|number} isActive
 * @property {number} [createdBy]
 * @property {string} [createdAt]
 * @property {number} [modifiedBy]
 * @property {string} [modifiedAt]
 */

export const getEmiDays = async (params = {}) => {
  const response = await axiosInstance.get('/EmiDayMaster', { params });
  return response.data;
};

export const getEmiDayById = async (id) => {
  const response = await axiosInstance.get(`/EmiDayMaster/${encodeURIComponent(id)}`);
  return response.data;
};

export const createEmiDay = async (data) => {
  const response = await axiosInstance.post('/EmiDayMaster', data);
  return response.data;
};

export const updateEmiDay = async (id, data) => {
  const response = await axiosInstance.put(`/EmiDayMaster/${encodeURIComponent(id)}`, data);
  return response.data;
};

export const updateEmiDayStatus = async (id, data) => {
  const response = await axiosInstance.put(`/EmiDayMaster/${encodeURIComponent(id)}/status`, data);
  return response.data;
};

export const deleteEmiDay = async (id) => {
  const response = await axiosInstance.delete(`/EmiDayMaster/${encodeURIComponent(id)}`);
  return response.data;
};
