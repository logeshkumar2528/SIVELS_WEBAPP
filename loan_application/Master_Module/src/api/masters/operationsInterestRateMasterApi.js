import axiosInstance from '../axiosInstance';

/**
 * @typedef {Object} OperationsInterestRateMaster
 * @property {number} [operationsInterestRateId]
 * @property {string} interestRateCode
 * @property {string} interestRateName
 * @property {boolean|number} isActive
 * @property {number} [createdBy]
 * @property {string} [createdAt]
 * @property {number} [modifiedBy]
 * @property {string} [modifiedAt]
 */

export const getOperationsInterestRates = async (params = {}) => {
  const response = await axiosInstance.get('/OperationsInterestRateMaster', { params });
  return response.data;
};

export const getOperationsInterestRateById = async (id) => {
  const response = await axiosInstance.get(`/OperationsInterestRateMaster/${encodeURIComponent(id)}`);
  return response.data;
};

export const createOperationsInterestRate = async (data) => {
  const response = await axiosInstance.post('/OperationsInterestRateMaster', data);
  return response.data;
};

export const updateOperationsInterestRate = async (id, data) => {
  const response = await axiosInstance.put(`/OperationsInterestRateMaster/${encodeURIComponent(id)}`, data);
  return response.data;
};

export const deleteOperationsInterestRate = async (id) => {
  const response = await axiosInstance.delete(`/OperationsInterestRateMaster/${encodeURIComponent(id)}`);
  return response.data;
};
